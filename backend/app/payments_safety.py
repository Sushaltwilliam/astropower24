"""Money safety: the checks around every rupee that moves.

- Recharge limits and velocity: a card-testing bot or a stolen account cannot pump money through
  the wallet (amount range, attempts per hour, a daily cap per customer).
- Webhook events are recorded by their id: a replayed or duplicated event is recognised and ignored.
- Reconciliation: an order whose app callback and webhook both went missing is settled from the
  provider's own records, so a customer who paid is always credited and nothing is credited twice.
- Ledger integrity: every wallet balance must equal its ledger, every ledger line must chain, and
  every recharge credit must match exactly one paid order (and the other way round).
- Anything suspicious reaches the owner by email, at most once an hour per kind of problem.
"""
import logging
import threading
import time
from datetime import timedelta

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .config import settings
from .models import Astrologer, PaymentEvent, PaymentOrder, User, WalletTxn, utcnow
from .notify import alert_admin
from .schemas import iso
from .services import audit, get_setting

log = logging.getLogger("astropower24.payments")

BANK_COOLING_HOURS = 48          # payouts pause this long after an expert changes bank details
RECONCILE_AFTER_MINUTES = 10     # an unpaid order younger than this may still be in checkout
RECONCILE_WITHIN_HOURS = 48      # older unpaid orders are abandoned; Razorpay orders expire anyway


# ---- Alerts, throttled so a flood of bad requests cannot flood the owner's inbox ----
_last_alert: dict[str, float] = {}
_alert_lock = threading.Lock()


def throttled_alert(kind: str, subject: str, body: str, every_seconds: int = 3600) -> bool:
    with _alert_lock:
        last = _last_alert.get(kind, 0.0)
        if time.monotonic() - last < every_seconds:
            return False
        _last_alert[kind] = time.monotonic()
    alert_admin(subject, body)
    return True


# ---- Recharge limits ----
def check_recharge_allowed(db: Session, user: User, amount_paise: int) -> None:
    """Refuse a recharge outside the configured range or faster than a person would ever recharge."""
    lo, hi = get_setting(db, "recharge_min_paise"), get_setting(db, "recharge_max_paise")
    if not lo <= amount_paise <= hi:
        _refuse(db, user, "amount", amount_paise, f"Recharge between ₹{lo / 100:,.0f} and ₹{hi / 100:,.0f}")
    now = utcnow()
    attempts = (db.query(func.count(PaymentOrder.id))
                .filter(PaymentOrder.user_id == user.id, PaymentOrder.created_at >= now - timedelta(hours=1)).scalar() or 0)
    if attempts >= get_setting(db, "recharge_attempts_per_hour"):
        _refuse(db, user, "attempts", amount_paise, "Too many recharge attempts in the last hour. Please try again later.", 429)
    paid_today = (db.query(func.coalesce(func.sum(PaymentOrder.amount_paise), 0))
                  .filter(PaymentOrder.user_id == user.id, PaymentOrder.status == "paid",
                          PaymentOrder.created_at >= now - timedelta(hours=24)).scalar() or 0)
    cap = get_setting(db, "recharge_daily_cap_paise")
    if paid_today + amount_paise > cap:
        _refuse(db, user, "daily_cap", amount_paise,
                f"Daily recharge limit of ₹{cap / 100:,.0f} reached. Try again tomorrow or contact support.")


def _refuse(db: Session, user: User, rule: str, amount_paise: int, message: str, status: int = 400) -> None:
    audit(db, user, "payment.limit_blocked", user_id=user.id, rule=rule, amount_paise=amount_paise)
    db.commit()
    raise HTTPException(status, message)


def recharge_limits(db: Session) -> dict:
    return {"min_paise": get_setting(db, "recharge_min_paise"), "max_paise": get_setting(db, "recharge_max_paise"),
            "daily_cap_paise": get_setting(db, "recharge_daily_cap_paise"),
            "attempts_per_hour": get_setting(db, "recharge_attempts_per_hour")}


# ---- Webhook events ----
def record_webhook_event(db: Session, event_id: str, kind: str, order_id: str = "", payment_id: str = "") -> PaymentEvent | None:
    """Claim an event id. None means it was processed before (a provider retry or a replay)."""
    event = PaymentEvent(event_id=event_id[:80], kind=(kind or "")[:60], order_id=(order_id or "")[:80], payment_id=(payment_id or "")[:80])
    db.add(event)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        return None
    return event


def webhook_rejected(db: Session, ip: str, reason: str) -> None:
    audit(db, None, "payment.webhook_rejected", ip=ip, reason=reason)
    db.commit()
    throttled_alert("webhook_rejected", "Payment webhook rejected",
                    f"A request to the payment webhook from {ip} was rejected: {reason}.\n\n"
                    "If this keeps happening, check that RAZORPAY_WEBHOOK_SECRET matches the Razorpay dashboard; "
                    "otherwise someone is probing the endpoint. Nothing was credited.")


# ---- Reconciliation with the provider ----
def reconcile_orders(db: Session, limit: int = 100) -> dict:
    """Settle orders that never got their callback or webhook, from the provider's own records."""
    report = {"checked": 0, "credited": 0, "failed": 0, "waiting": 0, "mismatched": 0, "errors": 0,
              "skipped": not settings.razorpay_key_id}
    if not settings.razorpay_key_id:
        return report
    from .routers.me import _finish_credit, _razorpay, _validate_captured_payment  # noqa: avoid an import cycle at load time
    now = utcnow()
    orders = (db.query(PaymentOrder)
              .filter(PaymentOrder.status == "created",
                      PaymentOrder.created_at <= now - timedelta(minutes=RECONCILE_AFTER_MINUTES),
                      PaymentOrder.created_at >= now - timedelta(hours=RECONCILE_WITHIN_HOURS))
              .order_by(PaymentOrder.id).limit(limit).all())
    if not orders:
        return report
    try:
        client = _razorpay()
    except Exception:
        report["errors"] = len(orders)
        return report
    for order in orders:
        report["checked"] += 1
        try:
            items = [p for p in (client.order.payments(order.provider_order_id) or {}).get("items", []) if isinstance(p, dict)]
        except Exception:
            log.warning("reconciliation: payment lookup failed for %s", order.provider_order_id)
            report["errors"] += 1
            continue
        captured = next((p for p in items if p.get("status") == "captured"), None)
        if captured:
            try:
                _validate_captured_payment(order, captured)
            except HTTPException as exc:
                report["mismatched"] += 1
                audit(db, None, "payment.mismatch", order_id=order.provider_order_id, payment_id=captured.get("id"),
                      user_id=order.user_id, reason=str(exc.detail))
                db.commit()
                throttled_alert("payment_mismatch", "Payment does not match its order",
                                f"Razorpay payment {captured.get('id')} for order {order.provider_order_id} (customer #{order.user_id}) "
                                f"was not credited: {exc.detail}. Review it under Finance > Payment history.")
                continue
            _finish_credit(db, order, captured["id"])
            user = db.get(User, order.user_id)
            audit(db, user, "payment.reconciled", user_id=order.user_id, order_id=order.provider_order_id,
                  payment_id=captured["id"], amount_paise=order.amount_paise)
            db.commit()
            report["credited"] += 1
        elif items and all(p.get("status") == "failed" for p in items):
            last = items[-1]
            order.status, order.provider_payment_id = "failed", str(last.get("id") or "")[:80]
            order.failure_reason = str(last.get("error_description") or last.get("error_reason") or "")[:255]
            db.commit()
            report["failed"] += 1
        else:
            report["waiting"] += 1
    return report


# ---- Ledger integrity ----
def ledger_integrity(db: Session, limit_problems: int = 50) -> dict:
    """Prove the books: wallet balances equal their ledgers, and recharge credits match paid orders one to one."""
    problems: list[dict] = []
    with_wallet = (db.query(User).filter((User.wallet_paise != 0) | User.id.in_(db.query(WalletTxn.user_id).distinct()))
                   .order_by(User.id).all())
    for u in with_wallet:
        running = 0
        for t in db.query(WalletTxn).filter_by(user_id=u.id).order_by(WalletTxn.created_at, WalletTxn.id).all():
            running += t.amount_paise
            if running < 0:
                problems.append({"kind": "negative_balance", "user_id": u.id, "txn_id": t.id})
                break
            if t.balance_after != running:
                problems.append({"kind": "ledger_chain", "user_id": u.id, "txn_id": t.id, "expected_paise": running, "recorded_paise": t.balance_after})
                break
        if running != u.wallet_paise:
            problems.append({"kind": "balance_mismatch", "user_id": u.id, "ledger_paise": running, "wallet_paise": u.wallet_paise})
    paid = db.query(PaymentOrder).filter(PaymentOrder.status == "paid").all()
    credits = {t.ref: t for t in db.query(WalletTxn).filter(WalletTxn.ref.like("pay:%")).all()}
    for o in paid:
        t = credits.pop(f"pay:{o.provider_order_id}", None)
        if t is None:
            problems.append({"kind": "paid_order_not_credited", "order_id": o.provider_order_id, "user_id": o.user_id, "amount_paise": o.amount_paise})
        elif t.amount_paise != o.amount_paise or t.user_id != o.user_id:
            problems.append({"kind": "credit_differs_from_order", "order_id": o.provider_order_id, "user_id": o.user_id,
                             "order_paise": o.amount_paise, "credited_paise": t.amount_paise})
    for ref, t in credits.items():
        problems.append({"kind": "credit_without_paid_order", "ref": ref, "user_id": t.user_id, "amount_paise": t.amount_paise})
    return {"users_checked": len(with_wallet), "orders_checked": len(paid), "problem_count": len(problems),
            "problems": problems[:limit_problems], "ok": not problems}


# ---- The scheduled check (also run on demand from the admin portal) ----
_last_report: dict | None = None


def last_report() -> dict | None:
    return _last_report


def run_safety_checks(db: Session) -> dict:
    global _last_report
    report = {"checked_at": iso(utcnow()), "reconciliation": reconcile_orders(db), "integrity": ledger_integrity(db)}
    _last_report = report
    integrity = report["integrity"]
    if not integrity["ok"]:
        log.error("ledger integrity: %d problem(s)", integrity["problem_count"])
        first = integrity["problems"][0]
        throttled_alert("integrity", f"Wallet ledger check found {integrity['problem_count']} problem(s)",
                        f"The scheduled check found a mismatch, for example: {first}.\n\n"
                        "Open Finance > Payment safety in the admin portal for the full list. No balance was changed automatically.",
                        every_seconds=6 * 3600)
    return report


# ---- Payouts ----
def payout_block_reason(db: Session, a: Astrologer) -> str | None:
    if a.bank_changed_at and utcnow() - a.bank_changed_at < timedelta(hours=BANK_COOLING_HOURS):
        return f"Your bank details were changed recently. For safety, payouts open {BANK_COOLING_HOURS} hours after a change."
    return None


def bank_recently_changed(a: Astrologer) -> bool:
    return bool(a.bank_changed_at and utcnow() - a.bank_changed_at < timedelta(hours=BANK_COOLING_HOURS))
