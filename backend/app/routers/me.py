"""Signed-in user: profile, birth details, account deletion, wallet and Razorpay recharge."""
import hashlib
import html
import hmac
import json
import logging
import secrets
import time
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse
from sqlalchemy.orm import Session
from sqlalchemy import func, update

from ..config import settings
from .. import tax
from ..db import get_db
from .. import astro_tools, horoscope, panchang
from functools import lru_cache
from ..models import (Astrologer, AuditLog, AvailabilityAlert, BrowserPush, Consultation, FamilyProfile, Favorite, PaymentOrder, PushToken,
                      User, WalletTxn)
from ..schemas import (AccountDelete, BirthIn, BrowserPushIn, MatchIn, FamilyProfileIn, ProfileUpdate, PushTokenIn, RechargeCreate, RechargeVerify, ReferralApply, Toggle,
                       astrologer_out, consultation_out, family_out, iso, user_out)
from ..notify import email_notice, push
from ..push_delivery import fcm_configured, web_configured
from ..payments_safety import check_recharge_allowed, recharge_limits, record_webhook_event, webhook_rejected
from ..security import client_ip, current_user, limiter
from ..services import audit, delete_account, free_minutes_for, get_setting, post_wallet, remove_family_profiles
from .catalog import busy_ids

router = APIRouter(tags=["me"])
log = logging.getLogger(__name__)


@router.get("/me")
def me(user: User = Depends(current_user), db: Session = Depends(get_db)):
    out = user_out(user)
    if user.role == "customer":
        out["free_minutes_available"] = free_minutes_for(db, user)  # welcome offer still unused?
        out["min_balance_minutes"] = get_setting(db, "min_balance_minutes")
    return out


@router.patch("/me")
def update_me(body: ProfileUpdate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    data = body.model_dump(exclude_unset=True)
    if data.get("birth_date"):
        try:
            born = date.fromisoformat(data["birth_date"])
        except ValueError:
            raise HTTPException(400, "Enter a real date of birth")
        today = date.today()
        age = today.year - born.year - ((today.month, today.day) < (born.month, born.day))
        if born.year < 1900 or born > today:
            raise HTTPException(400, "Enter a real date of birth")
        if age < 18 and user.role == "customer":
            raise HTTPException(400, "AstroPower24 is for adults. You must be 18 or older to consult.")
    if user.role == "customer" and ("birth_date" in data or "birth_place" in data):
        # Date and place of birth go together: the chart needs both (the time may be unknown).
        place = (data["birth_place"] if "birth_place" in data else user.birth_place) or ""
        if (data.get("birth_date") or user.birth_date) and len(place.strip()) < 2:
            raise HTTPException(400, "Enter your place of birth")
        if "birth_place" in data:
            data["birth_place"] = place.strip()
    if "email" in data and data["email"]:
        data["email"] = data["email"].strip().lower()
        clash = db.query(User).filter(User.email == data["email"], User.id != user.id).first()
        if clash:
            raise HTTPException(400, "That email is already used by another account")
    for k, v in data.items():
        setattr(user, k, v)
    if data:
        audit(db, user, "profile.updated", user_id=user.id, role=user.role, fields=sorted(data))
    db.commit()
    return user_out(user)


# ---- Favourites and "notify me when online" ----
def _approved(db: Session, aid: int) -> Astrologer:
    a = db.get(Astrologer, aid)
    if not a or a.status != "approved":
        raise HTTPException(404, "Astrologer not found")
    return a


@router.post("/astrologers/{aid}/favorite")
def set_favorite(aid: int, body: Toggle, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _approved(db, aid)
    row = db.query(Favorite).filter_by(user_id=user.id, astrologer_id=aid).first()
    if body.on and not row:
        db.add(Favorite(user_id=user.id, astrologer_id=aid))
    elif not body.on and row:
        db.delete(row)
    db.commit()
    from .catalog import follower_counts
    return {"on": body.on, "followers": follower_counts(db, aid).get(aid, 0)}


@router.post("/astrologers/{aid}/alert")
def set_alert(aid: int, body: Toggle, user: User = Depends(current_user), db: Session = Depends(get_db)):
    a = _approved(db, aid)
    row = db.query(AvailabilityAlert).filter_by(user_id=user.id, astrologer_id=aid).first()
    if body.on and not row:
        if a.is_online and aid not in busy_ids(db):
            raise HTTPException(409, f"{a.display_name} is available now")
        db.add(AvailabilityAlert(user_id=user.id, astrologer_id=aid))
    elif not body.on and row:
        db.delete(row)
    db.commit()
    return {"on": body.on}


@router.get("/me/saved")
def saved(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """IDs of favourite astrologers and pending 'notify me' alerts, to colour the buttons."""
    return {"favorites": [f.astrologer_id for f in db.query(Favorite).filter_by(user_id=user.id)],
            "alerts": [x.astrologer_id for x in db.query(AvailabilityAlert).filter_by(user_id=user.id)]}


@router.get("/me/favorites")
def favorites(user: User = Depends(current_user), db: Session = Depends(get_db)):
    ids = [f.astrologer_id for f in db.query(Favorite).filter_by(user_id=user.id).order_by(Favorite.created_at.desc(), Favorite.id.desc())]
    rows = {a.id: a for a in db.query(Astrologer).filter(Astrologer.id.in_(ids), Astrologer.status == "approved")}
    busy = busy_ids(db)
    return [astrologer_out(rows[i], busy=i in busy) for i in ids if i in rows]


# ---- Family profiles ----
MAX_FAMILY = 10


def _own_profile(db: Session, user: User, pid: int) -> FamilyProfile:
    f = db.get(FamilyProfile, pid)
    if not f or f.user_id != user.id:
        raise HTTPException(404, "Profile not found")
    return f


def _check_birth_date(value: str) -> None:
    try:
        born = date.fromisoformat(value)
    except ValueError:
        raise HTTPException(400, "Enter a real date of birth")
    if born.year < 1900 or born > date.today():
        raise HTTPException(400, "Enter a real date of birth")


@router.get("/me/family")
def family(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return [family_out(f) for f in db.query(FamilyProfile).filter_by(user_id=user.id).order_by(FamilyProfile.id)]


@router.post("/me/family")
def add_family(body: FamilyProfileIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if db.query(FamilyProfile).filter_by(user_id=user.id).count() >= MAX_FAMILY:
        raise HTTPException(400, f"You can save up to {MAX_FAMILY} family profiles")
    _check_birth_date(body.birth_date)
    f = FamilyProfile(user_id=user.id, **body.model_dump())
    db.add(f)
    db.commit()
    return family_out(f)


@router.put("/me/family/{pid}")
def edit_family(pid: int, body: FamilyProfileIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    f = _own_profile(db, user, pid)
    _check_birth_date(body.birth_date)
    for k, v in body.model_dump().items():
        setattr(f, k, v)
    db.commit()
    return family_out(f)


@router.delete("/me/family/{pid}")
def delete_family(pid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _own_profile(db, user, pid)
    remove_family_profiles(db, [pid])
    db.commit()
    return {"ok": True}


# ---- Remedies and horoscope ----
@router.get("/me/remedies")
def my_remedies(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = (db.query(Consultation).filter(Consultation.customer_id == user.id, Consultation.remedies != "")
            .order_by(Consultation.created_at.desc(), Consultation.id.desc()).limit(100).all())
    return [consultation_out(c, user) for c in rows]


@router.get("/panchang")
def daily_panchang(day: str = "", lat: float = 28.6139, lon: float = 77.2090):
    """Today's (or any day's) panchang for a place in India; New Delhi by default. Public."""
    if not (6 <= lat <= 37 and 68 <= lon <= 98):
        raise HTTPException(400, "Panchang is calculated for places in India")
    try:
        d = date.fromisoformat(day) if day else horoscope.today_ist()
    except ValueError:
        raise HTTPException(400, "Use a date like 2026-11-04")
    return _panchang_cached(d.isoformat(), round(lat, 2), round(lon, 2))


@lru_cache(maxsize=256)
def _panchang_cached(day: str, lat: float, lon: float) -> dict:
    return panchang.panchang(date.fromisoformat(day), lat, lon)


def _birth(body: BirthIn) -> dict:
    try:
        born = date.fromisoformat(body.date)
    except ValueError:
        raise HTTPException(400, "Enter a real date of birth")
    if not 1900 <= born.year <= date.today().year:
        raise HTTPException(400, "Enter a real date of birth")
    return astro_tools.birth_chart(body.date, body.time or None)


@router.post("/birth-chart")
def birth_chart(body: BirthIn, request: Request):
    """Moon sign, nakshatra and the other basics of a birth chart. Public, rate-limited."""
    limiter.check(f"astro-tools:{client_ip(request)}", 120, 3600)
    return {k: v for k, v in _birth(body).items() if not k.startswith("_")}


@router.post("/matching")
def kundli_matching(body: MatchIn, request: Request):
    """Ashtakoota (Gun Milan) score out of 36 for two birth dates and times. Public, rate-limited."""
    limiter.check(f"astro-tools:{client_ip(request)}", 120, 3600)
    return astro_tools.match(_birth(body.boy), _birth(body.girl))


@router.get("/horoscope/{sign}")
def horoscope_for(sign: str, lang: str = "en", db: Session = Depends(get_db)):
    if sign not in horoscope.SIGNS:
        raise HTTPException(404, "Unknown sign")
    return horoscope.for_sign(db, sign, lang=lang)


@router.get("/me/horoscope")
def my_horoscope(lang: str = "en", user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not user.birth_date:
        raise HTTPException(404, "Add your date of birth to see your horoscope")
    return horoscope.for_sign(db, horoscope.sun_sign(user.birth_date), lang=lang)


# ---- GST invoices for wallet recharges ----
INVOICE_TTL = 600


def _invoice_sig(txn_id: int, exp: int) -> str:
    return hmac.new(settings.jwt_secret.encode(), f"invoice:{txn_id}:{exp}".encode(), hashlib.sha256).hexdigest()


@router.post("/wallet/invoices/{txn_id}/link")
def invoice_link(txn_id: int, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """A link that opens the invoice in a browser for 10 minutes (browsers can't send our sign-in header)."""
    t = db.get(WalletTxn, txn_id)
    if not t or t.user_id != user.id or t.kind != "recharge":
        raise HTTPException(404, "Invoice not found")
    exp = int(time.time()) + INVOICE_TTL
    return {"url": str(request.url_for("invoice_page", txn_id=txn_id)) + f"?exp={exp}&sig={_invoice_sig(txn_id, exp)}"}


INVOICE_PAGE = """<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title} {number}</title><style>body{{font-family:system-ui,sans-serif;color:#1d1d1f;max-width:720px;margin:24px auto;padding:0 18px}}
h1{{font-size:22px;margin:0}}table{{width:100%;border-collapse:collapse;margin-top:18px}}td,th{{padding:10px 6px;border-bottom:1px solid #e5e5e5;text-align:left}}
td.r,th.r{{text-align:right}}.muted{{color:#6e6e73;font-size:13px}}.top{{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap}}
button{{margin-top:22px;background:#7A0E15;color:#fff;border:0;padding:12px 22px;border-radius:24px;font-size:15px}}@media print{{button{{display:none}}}}</style></head>
<body><div class="top"><div><h1>{title}</h1><div class="muted">No. {number} · {date}</div></div>
<div style="text-align:right"><b>{seller}</b><div class="muted">{address}</div><div class="muted">{gstin}</div></div></div>
<p><b>Billed to</b><br>{customer}<br><span class="muted">{contact}</span><br><span class="muted">{place}</span></p>
<table><tr><th>Description</th><th class="r">Amount</th></tr>
<tr><td>AstroPower24 wallet recharge (online consultation services)</td><td class="r">₹{base}</td></tr>
{tax_rows}
<tr><th>Total paid</th><th class="r">₹{total}</th></tr></table>
<p class="muted">Payment reference: {ref}. This is a computer-generated document.</p>
<button onclick="window.print()">Print or save as PDF</button></body></html>"""


def _tax_rows(order: PaymentOrder | None, gst: int, base: int) -> str:
    """CGST + SGST for Rajasthan, IGST elsewhere, as the GST rules require on the invoice."""
    pct = lambda part: f"{round(part * 100 / base, 2):g}" if base else "0"  # noqa: E731
    row = lambda label, part: f'<tr><td>{label} @ {pct(part)}%</td><td class="r">₹{part / 100:.2f}</td></tr>'  # noqa: E731
    if order and order.tax_region == "RJ" and (order.cgst_paise or order.sgst_paise):
        return row("CGST", order.cgst_paise) + row("SGST", order.sgst_paise)
    if order and order.igst_paise:
        return row("IGST", order.igst_paise)
    return row("GST", gst)


def _place_of_supply(order: PaymentOrder | None) -> str:
    if not order or not order.tax_state:
        return ""
    return "Customer outside India" if order.tax_region == "INTL" else f"Place of supply: {order.tax_state}"


@router.get("/invoice/{txn_id}", response_class=HTMLResponse, name="invoice_page")
def invoice_page(txn_id: int, exp: int, sig: str, db: Session = Depends(get_db)):
    if exp < time.time() or not hmac.compare_digest(sig, _invoice_sig(txn_id, exp)):
        raise HTTPException(403, "This invoice link has expired. Open it again from the app.")
    t = db.get(WalletTxn, txn_id)
    if not t or t.kind != "recharge":
        raise HTTPException(404, "Invoice not found")
    u = db.get(User, t.user_id)
    order = db.query(PaymentOrder).filter_by(provider_order_id=(t.ref or "").removeprefix("pay:")).first()
    total = order.payable_paise if order and order.payable_paise else int(round(t.amount_paise * (100 + get_setting(db, "gst_percent")) / 100))
    gst = total - t.amount_paise
    gstin = get_setting(db, "business_gstin")
    e = html.escape
    page = INVOICE_PAGE.format(
        title="Tax invoice" if gstin else "Payment receipt", number=f"AP24-{t.created_at:%Y}-{t.id:06d}",
        date=f"{t.created_at:%d %b %Y}", seller=e(get_setting(db, "business_name") or "AstroPower24"),
        address=e(get_setting(db, "business_address")), gstin=f"GSTIN {e(gstin)}" if gstin else "",
        customer=e(u.name or "Customer"), contact=e(u.phone or u.email or ""),
        base=f"{t.amount_paise / 100:.2f}", total=f"{total / 100:.2f}", ref=e(t.ref or ""),
        tax_rows=_tax_rows(order, gst, t.amount_paise), place=e(_place_of_supply(order)))
    return HTMLResponse(page, headers={"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'",
                                       "Cache-Control": "no-store"})


@router.post("/me/push-token")
def add_push_token(body: PushTokenIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Register this phone for notifications. A token moves to whoever signed in on the phone last."""
    row = db.query(PushToken).filter_by(token=body.token).first()
    if row:
        row.user_id, row.platform, row.provider = user.id, body.platform, body.provider
    else:
        db.add(PushToken(user_id=user.id, token=body.token, platform=body.platform, provider=body.provider))
    db.commit()
    return {"ok": True}


@router.post("/me/push-token/remove")
def remove_push_token(body: PushTokenIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Called on sign-out so the phone stops getting this account's notifications."""
    db.query(PushToken).filter_by(token=body.token, user_id=user.id).delete()
    db.commit()
    return {"ok": True}


@router.get("/me/notifications")
def notifications_info(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {"enabled": settings.push_enabled, "android_available": fcm_configured(),
            "web_available": web_configured(), "web_public_key": settings.web_push_public_key if web_configured() else None,
            "registered_devices": db.query(PushToken).filter_by(user_id=user.id).count(),
            "registered_browsers": db.query(BrowserPush).filter_by(user_id=user.id).count()}


@router.post("/me/browser-push")
def register_browser(body: BrowserPushIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not settings.push_enabled or not web_configured():
        raise HTTPException(503, "Browser notifications are not available yet")
    if not body.keys:
        raise HTTPException(400, "Subscription keys are required")
    row = db.query(BrowserPush).filter_by(endpoint=body.endpoint).first()
    if row:
        row.user_id, row.keys = user.id, body.keys
    else:
        db.add(BrowserPush(user_id=user.id, endpoint=body.endpoint, keys=body.keys))
    db.commit()
    return {"ok": True}


@router.post("/me/browser-push/remove")
def remove_browser(body: BrowserPushIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    db.query(BrowserPush).filter_by(user_id=user.id, endpoint=body.endpoint).delete()
    db.commit()
    return {"ok": True}


@router.post("/me/notifications/test")
def test_notification(user: User = Depends(current_user), db: Session = Depends(get_db)):
    limiter.check(f"push-test:{user.id}", 3, 60)
    if not settings.push_enabled:
        raise HTTPException(503, "Notifications are not available yet")
    if not (db.query(PushToken).filter_by(user_id=user.id).first() or db.query(BrowserPush).filter_by(user_id=user.id).first()):
        raise HTTPException(400, "Enable notifications on this device first")
    push(db, [user.id], "AstroPower24 notifications", "Notifications are ready on this device.",
         "/admin" if user.role == "admin" else "/astro" if user.role == "astrologer" else "/")
    return {"queued": True}


@router.post("/me/delete")
def delete_me(body: AccountDelete, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Permanently erase this account's personal data. Wallet balance is forfeited; money records are kept as the law requires."""
    if not body.confirm:
        raise HTTPException(400, "Please confirm you want to delete your account")
    if user.role == "admin":
        raise HTTPException(400, "Admin accounts are removed by the server operator")
    delete_account(db, user)
    db.commit()
    return {"ok": True}


@router.get("/wallet")
def wallet(user: User = Depends(current_user), db: Session = Depends(get_db)):
    txns = (db.query(WalletTxn).filter(WalletTxn.user_id == user.id)
            .order_by(WalletTxn.created_at.desc(), WalletTxn.id.desc()).limit(100).all())
    return {
        "balance_paise": user.wallet_paise,
        "packs_paise": get_setting(db, "recharge_packs_paise"),
        "gst_percent": get_setting(db, "gst_percent"),
        "razorpay_key_id": settings.razorpay_key_id or None,
        "mock_payments": not settings.razorpay_key_id,
        "limits": recharge_limits(db),
        "bonus": {"percent": get_setting(db, "recharge_bonus_percent"), "min_paise": get_setting(db, "recharge_bonus_min_paise")},
        "referral_bonus_paise": get_setting(db, "referral_bonus_paise"),
        "pending_orders": [{"order_id": o.provider_order_id, "amount_paise": o.amount_paise,
                            "status": o.status} for o in db.query(PaymentOrder).filter(
                                PaymentOrder.user_id == user.id, PaymentOrder.status != "paid"
                            ).order_by(PaymentOrder.id.desc()).limit(5)],
        "transactions": [{"id": t.id, "amount_paise": t.amount_paise, "balance_after": t.balance_after,
                          "kind": t.kind, "description": t.description, "created_at": iso(t.created_at)}
                         for t in txns],
    }


def _razorpay():
    import razorpay
    return razorpay.Client(auth=(settings.razorpay_key_id, settings.razorpay_key_secret))


def _credit_order(db: Session, order: PaymentOrder, payment_id: str) -> bool:
    # A callback, webhook and app refresh can arrive together. Claim the order with one
    # conditional write, in the same transaction as its ledger entry.
    claimed = db.execute(update(PaymentOrder).where(
        PaymentOrder.id == order.id, PaymentOrder.status != "paid"
    ).values(status="paid", provider_payment_id=payment_id, failure_reason=""),
        execution_options={"synchronize_session": False}).rowcount
    if not claimed:
        return False
    db.refresh(order)
    user = db.get(User, order.user_id)
    credited = post_wallet(db, user, order.amount_paise, "recharge", "Wallet recharge",
                           ref=f"pay:{order.provider_order_id}") is not None
    if credited:
        audit(db, user, "wallet.recharged", user_id=user.id, amount_paise=order.amount_paise, payable_paise=order.payable_paise,
              order_id=order.provider_order_id, payment_id=payment_id)
        _reward_recharge(db, user, order)
    return credited


def _reward_recharge(db: Session, user: User, order: PaymentOrder) -> None:
    """Promotions settled together with the recharge: the bonus on bigger packs, and the invite reward
    when an invited customer recharges for the first time. Every credit has its own idempotency key."""
    percent = get_setting(db, "recharge_bonus_percent")
    if percent and order.amount_paise >= get_setting(db, "recharge_bonus_min_paise"):
        bonus = int(round(order.amount_paise * percent / 100))
        if bonus and post_wallet(db, user, bonus, "bonus", f"{percent:g}% recharge bonus", ref=f"bonus:{order.provider_order_id}") is not None:
            audit(db, user, "wallet.bonus", user_id=user.id, amount_paise=bonus, order_id=order.provider_order_id, percent=percent)
    reward = get_setting(db, "referral_bonus_paise")
    if reward and user.referred_by_id:
        paid_orders = db.query(func.count(PaymentOrder.id)).filter(PaymentOrder.user_id == user.id, PaymentOrder.status == "paid").scalar() or 0
        if paid_orders == 1:  # this one: the first recharge
            friend = db.get(User, user.referred_by_id)
            if post_wallet(db, user, reward, "bonus", "Invite reward: welcome to AstroPower24", ref=f"referral:{order.provider_order_id}:new") is not None:
                audit(db, user, "wallet.referral", user_id=user.id, amount_paise=reward, referrer_id=user.referred_by_id, order_id=order.provider_order_id)
            if friend and not friend.is_blocked and not friend.deleted_at and post_wallet(
                    db, friend, reward, "bonus", f"Invite reward: {user.name or 'your friend'} made a first recharge",
                    ref=f"referral:{order.provider_order_id}:referrer") is not None:
                audit(db, friend, "wallet.referral", user_id=friend.id, amount_paise=reward, invited_id=user.id, order_id=order.provider_order_id)
                push(db, [friend.id], "Invite reward", f"{user.name or 'Your friend'} just recharged. ₹{reward / 100:.0f} is in your wallet.", "/wallet")


CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O or 1/I: easy to read out loud


def _referral_code(db: Session, user: User) -> str:
    if not user.referral_code:
        for _ in range(20):
            code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(6))
            if not db.query(User.id).filter(User.referral_code == code).first():
                user.referral_code = code
                db.commit()
                break
    return user.referral_code or ""


def _referral_out(db: Session, user: User) -> dict:
    reward = get_setting(db, "referral_bonus_paise")
    invited = db.query(func.count(User.id)).filter(User.referred_by_id == user.id).scalar() or 0
    rewarded = (db.query(func.count(WalletTxn.id)).filter(WalletTxn.user_id == user.id, WalletTxn.ref.like("referral:%:referrer")).scalar() or 0)
    earned = (db.query(func.coalesce(func.sum(WalletTxn.amount_paise), 0))
              .filter(WalletTxn.user_id == user.id, WalletTxn.ref.like("referral:%:referrer")).scalar() or 0)
    recharged = db.query(PaymentOrder.id).filter(PaymentOrder.user_id == user.id, PaymentOrder.status == "paid").first() is not None
    code = _referral_code(db, user)
    return {
        "enabled": bool(reward), "code": code, "bonus_paise": reward, "invited": invited, "rewarded": rewarded, "earned_paise": earned,
        "can_enter_code": not user.referred_by_id and not recharged,
        "share_text": (f"Join me on AstroPower24 and talk to verified astrologers. Use my invite code {code} and we both get "
                       f"₹{reward / 100:.0f} wallet credit on your first recharge."),
    }


@router.get("/me/sign-ins")
def my_sign_ins(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The last sign-ins to this account, so a stranger's session is noticed. Pair with "Sign out of all devices"."""
    rows = (db.query(AuditLog).filter(AuditLog.actor_id == user.id, AuditLog.action.in_(("auth.login", "admin.login")))
            .order_by(AuditLog.id.desc()).limit(10).all())
    return [{"at": iso(r.created_at), "ip": (r.detail or {}).get("ip", ""), "method": (r.detail or {}).get("method", "password"),
             "new_account": bool((r.detail or {}).get("new"))} for r in rows]


@router.get("/me/referral")
def my_referral(user: User = Depends(current_user), db: Session = Depends(get_db)):
    if user.role != "customer":
        raise HTTPException(403, "Invites are for customers")
    return _referral_out(db, user)


@router.post("/me/referral")
def apply_referral(body: ReferralApply, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Enter a friend's code, once, before the first recharge. The reward is paid when that recharge happens."""
    if user.role != "customer":
        raise HTTPException(403, "Invites are for customers")
    limiter.check(f"referral:{user.id}", 10, 3600)  # codes cannot be guessed by trying many
    if user.referred_by_id:
        raise HTTPException(409, "An invite code is already on this account")
    if db.query(PaymentOrder.id).filter(PaymentOrder.user_id == user.id, PaymentOrder.status == "paid").first():
        raise HTTPException(400, "Invite codes can be used only before your first recharge")
    code = body.code.strip().upper().replace("-", "")
    friend = db.query(User).filter(User.referral_code == code, User.role == "customer").first()
    if not friend or friend.id == user.id or friend.is_blocked or friend.deleted_at:
        raise HTTPException(404, "That invite code was not found")
    user.referred_by_id = friend.id
    audit(db, user, "referral.applied", user_id=user.id, referrer_id=friend.id)
    db.commit()
    return _referral_out(db, user)


def _finish_credit(db: Session, order: PaymentOrder, payment_id: str) -> None:
    credited = _credit_order(db, order, payment_id)
    db.commit()
    if not credited:
        return
    user = db.get(User, order.user_id)
    email_notice(user.email, f"Recharge of ₹{order.amount_paise / 100:.0f} added to your wallet",
                 f"₹{order.amount_paise / 100:.2f} was added to your AstroPower24 wallet"
                 + (f" (you paid ₹{order.payable_paise / 100:.2f} including GST)" if order.payable_paise else "")
                 + f".\nPayment reference: {payment_id}\n\nYour invoice is under Wallet > Recharge history in the app.")


def _validate_captured_payment(order: PaymentOrder, payment: dict) -> None:
    """A valid signature proves origin, not capture or the amount actually received."""
    if (not isinstance(payment, dict) or not isinstance(payment.get("id"), str)
            or not payment["id"].startswith("pay_")
            or payment.get("order_id") != order.provider_order_id
            or payment.get("amount") != order.payable_paise
            or payment.get("currency") != "INR"):
        raise HTTPException(400, "Payment details do not match this recharge")
    notes = payment.get("notes")
    if isinstance(notes, dict) and str(notes.get("user_id", "") or "") not in ("", str(order.user_id)):
        raise HTTPException(400, "Payment details do not match this recharge")
    if payment.get("status") != "captured" or payment.get("amount_refunded", 0):
        raise HTTPException(409, "Payment is not captured yet. Check your wallet again shortly.")


def _fetch_captured_payment(order: PaymentOrder, payment_id: str) -> dict:
    try:
        payment = _razorpay().payment.fetch(payment_id)
    except Exception:
        log.warning("Razorpay payment lookup failed")
        raise HTTPException(503, "We couldn't confirm your payment yet. Check your wallet again shortly.")
    if not isinstance(payment, dict) or payment.get("id") != payment_id:
        raise HTTPException(400, "Payment verification failed")
    _validate_captured_payment(order, payment)
    return payment


@router.post("/wallet/recharge")
def create_recharge(body: RechargeCreate, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Create a payment order. The customer pays amount + GST; the wallet gets `amount_paise`."""
    limiter.check(f"recharge-ip:{client_ip(request)}", 30, 3600)
    check_recharge_allowed(db, user, body.amount_paise)
    if body.state:
        if body.state != tax.OUTSIDE_INDIA and body.state not in tax.INDIAN_STATES:
            raise HTTPException(400, "Choose your state from the list")
        user.state = body.state
        user.country = "Outside India" if body.state == tax.OUTSIDE_INDIA else "India"
    region = tax.region_for(user.state, user.country, user.phone, get_setting(db, "business_state") or "Rajasthan")
    split = tax.split(body.amount_paise, region, get_setting(db, "gst_percent"), get_setting(db, "gst_international_percent"))
    payable = body.amount_paise + split["gst_paise"]
    if settings.razorpay_key_id:
        try:
            rp = _razorpay().order.create({"amount": payable, "currency": "INR", "receipt": f"u{user.id}-{secrets.token_hex(4)}",
                                           "notes": {"user_id": str(user.id), "wallet_paise": str(body.amount_paise)}})
        except Exception:
            log.warning("Razorpay order creation failed")
            raise HTTPException(503, "Payments are temporarily unavailable. Please try again.")
        order_id = rp["id"]
    else:
        if settings.is_production:
            raise HTTPException(503, "Payments are not configured")
        order_id = f"mock_order_{secrets.token_hex(8)}"
    db.add(PaymentOrder(user_id=user.id, provider_order_id=order_id, amount_paise=body.amount_paise, payable_paise=payable,
                        tax_region=region, tax_state=user.state or "", gst_paise=split["gst_paise"], cgst_paise=split["cgst_paise"],
                        sgst_paise=split["sgst_paise"], igst_paise=split["igst_paise"]))
    audit(db, user, "wallet.recharge_started", user_id=user.id, amount_paise=body.amount_paise, payable_paise=payable, order_id=order_id)
    db.commit()
    return {"order_id": order_id, "amount_paise": body.amount_paise, "payable_paise": payable, "tax_region": region, **split,
            "currency": "INR", "razorpay_key_id": settings.razorpay_key_id or None,
            "mock": not settings.razorpay_key_id, "prefill": {"name": user.name, "email": user.email, "contact": user.phone}}


@router.post("/wallet/verify")
def verify_recharge(body: RechargeVerify, user: User = Depends(current_user), db: Session = Depends(get_db)):
    limiter.check(f"verify-user:{user.id}", 30, 3600)
    order = db.query(PaymentOrder).filter_by(provider_order_id=body.razorpay_order_id, user_id=user.id).first()
    if not order:
        raise HTTPException(404, "Order not found")
    if settings.razorpay_key_id:
        expected = hmac.new(settings.razorpay_key_secret.encode(),
                            f"{body.razorpay_order_id}|{body.razorpay_payment_id}".encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected, body.razorpay_signature):
            raise HTTPException(400, "Payment verification failed")
        _fetch_captured_payment(order, body.razorpay_payment_id)
    elif settings.is_production or not body.razorpay_order_id.startswith("mock_order_"):
        raise HTTPException(400, "Payment verification failed")
    _finish_credit(db, order, body.razorpay_payment_id)
    db.refresh(user)
    return {"balance_paise": user.wallet_paise}


@router.get("/wallet/orders/{order_id}")
def recharge_status(order_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Recover a completed checkout even when its redirect or webhook was interrupted."""
    order = db.query(PaymentOrder).filter_by(provider_order_id=order_id, user_id=user.id).first()
    if not order:
        raise HTTPException(404, "Order not found")
    if order.status != "paid" and settings.razorpay_key_id:
        try:
            payments = _razorpay().order.payments(order_id).get("items", [])
        except Exception:
            raise HTTPException(503, "We couldn't confirm your payment yet. Check your wallet again shortly.")
        for payment in payments:
            if payment.get("status") == "captured":
                _validate_captured_payment(order, payment)
                _finish_credit(db, order, payment["id"])
                break
    db.refresh(user)
    db.refresh(order)
    return {"status": order.status, "balance_paise": user.wallet_paise}


PAY_PAGE = """<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AstroPower24 payment</title><style>body{{font-family:system-ui;background:#FBF7EF;color:#2B2118;display:flex;
align-items:center;justify-content:center;height:100vh;margin:0;text-align:center}}button{{background:#B8892F;color:#fff;border:0;
padding:14px 28px;border-radius:28px;font-size:16px}}</style></head><body><div><h2>₹{amount}</h2><p>Wallet recharge</p>
<button id="pay">Pay now</button></div><script nonce="{nonce}" src="https://checkout.razorpay.com/v1/checkout.js"></script><script nonce="{nonce}">
var opts={{key:"{key}",order_id:"{order}",name:"AstroPower24",description:"Wallet recharge",
callback_url:"{callback}",redirect:true,theme:{{color:"#B8892F"}}}};
var rzp=new Razorpay(opts);document.getElementById('pay').onclick=function(){{rzp.open()}};rzp.open();</script></body></html>"""

DONE_PAGE = """<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="font-family:system-ui;background:#FBF7EF;text-align:center;padding-top:30vh;color:#2B2118">
<h2>{title}</h2><p>You can close this window and return to the AstroPower24 app.</p></body></html>"""


@router.get("/pay/{order_id}", response_class=HTMLResponse)
def pay_page(order_id: str, request: Request, db: Session = Depends(get_db)):
    """Hosted checkout for the mobile apps (opened in the in-app browser)."""
    order = db.query(PaymentOrder).filter_by(provider_order_id=order_id).first()
    if not order or not settings.razorpay_key_id:
        raise HTTPException(404, "Order not found")
    payable = (order.payable_paise or order.amount_paise) / 100
    callback = str(request.url_for("pay_callback"))
    nonce = secrets.token_urlsafe(16)
    page = PAY_PAGE.format(amount=f"{payable:.2f}", key=settings.razorpay_key_id, order=html.escape(order_id), callback=callback, nonce=nonce)
    # Only our page's own scripts and Razorpay may run here; nobody can frame it to phish a payment.
    csp = (f"default-src 'none'; script-src 'nonce-{nonce}' https://checkout.razorpay.com; style-src 'unsafe-inline'; "
           "img-src https: data:; connect-src https://*.razorpay.com; frame-src https://api.razorpay.com https://checkout.razorpay.com; "
           "form-action 'self' https://api.razorpay.com; frame-ancestors 'none'; base-uri 'none'")
    return HTMLResponse(page, headers={"Content-Security-Policy": csp})


@router.post("/pay/callback", response_class=HTMLResponse, name="pay_callback")
async def pay_callback(request: Request, db: Session = Depends(get_db)):
    form = await request.form()
    order_id, payment_id, sig = (str(form.get(k, "")) for k in ("razorpay_order_id", "razorpay_payment_id", "razorpay_signature"))
    order = db.query(PaymentOrder).filter_by(provider_order_id=order_id).first()
    expected = hmac.new(settings.razorpay_key_secret.encode(), f"{order_id}|{payment_id}".encode(), hashlib.sha256).hexdigest()
    if not order or not settings.razorpay_key_secret or not hmac.compare_digest(expected, sig):
        return DONE_PAGE.format(title="Payment could not be verified")
    try:
        _fetch_captured_payment(order, payment_id)
    except HTTPException as exc:
        return DONE_PAGE.format(title=html.escape(str(exc.detail)))
    _finish_credit(db, order, payment_id)
    return DONE_PAGE.format(title="Payment successful")


@router.post("/payments/razorpay/webhook")
async def razorpay_webhook(request: Request, db: Session = Depends(get_db)):
    """Backup credit path for payments whose app callback never arrived."""
    raw = await request.body()
    sig = request.headers.get("X-Razorpay-Signature", "")
    if not settings.razorpay_webhook_secret:
        raise HTTPException(503, "Webhook not configured")
    expected = hmac.new(settings.razorpay_webhook_secret.encode(), raw, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, sig):
        # Logged and alerted: a wrong secret is a setup problem, a stream of these is someone probing.
        ip = client_ip(request)
        limiter.check(f"webhook-bad:{ip}", 20, 600)
        webhook_rejected(db, ip, "bad signature")
        raise HTTPException(400, "Bad signature")
    try:
        event = json.loads(raw)
        if not isinstance(event, dict):
            raise ValueError()
    except (ValueError, TypeError):
        raise HTTPException(400, "Invalid webhook payload")
    kind = str(event.get("event") or "")
    payment: dict | None = None
    if kind in ("payment.captured", "order.paid", "payment.failed"):
        try:
            payment = event["payload"]["payment"]["entity"]
            if not isinstance(payment, dict) or not isinstance(payment.get("id"), str):
                raise ValueError()
        except (KeyError, TypeError, ValueError):
            raise HTTPException(400, "Invalid webhook payment")
    # Every delivery is recorded by Razorpay's event id (or the body's hash when the header is absent):
    # a retry or a replayed copy is answered OK and changes nothing.
    event_id = request.headers.get("x-razorpay-event-id") or "sha256:" + hashlib.sha256(raw).hexdigest()[:48]
    recorded = record_webhook_event(db, event_id, kind, (payment or {}).get("order_id") or "", (payment or {}).get("id") or "")
    if recorded is None:
        return {"ok": True, "duplicate": True}
    recorded.outcome = "ignored"
    if payment is not None:
        order = db.query(PaymentOrder).filter_by(provider_order_id=payment.get("order_id")).first()
        if order and kind == "payment.failed":
            # Keep the attempt for the admin's payment history; a later successful attempt still credits.
            db.execute(update(PaymentOrder).where(PaymentOrder.id == order.id, PaymentOrder.status != "paid").values(
                status="failed", provider_payment_id=payment["id"],
                failure_reason=str(payment.get("error_description") or payment.get("error_reason") or "")[:255]))
            recorded.outcome = "failed"
            audit(db, None, "payment.failed", user_id=order.user_id, order_id=order.provider_order_id, payment_id=payment["id"],
                  amount_paise=order.amount_paise, reason=str(payment.get("error_description") or payment.get("error_reason") or "")[:120])
        elif order:
            _validate_captured_payment(order, payment)
            recorded.outcome = "credited"
            _finish_credit(db, order, payment["id"])
        else:
            recorded.outcome = "unmatched"
    db.commit()
    return {"ok": True}
