"""Admin portal: approvals, users, pricing/commission, live sessions, refunds, payouts, tickets."""
import hashlib
import hmac
import os
import time
from datetime import date, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from fastapi.responses import Response
from sqlalchemy import func, update
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from .. import horoscope
from ..models import Astrologer, AuditLog, SafetyReport, Testimonial, Consultation, DailyHoroscope, PaymentEvent, PaymentOrder, Payout, SecurityAlarm, PushToken, SentMessage, Ticket, User, WalletTxn, utcnow
from ..bank import bank_number, kyc_number, masked_bank, masked_kyc
from ..notify import email_notice, push
from .. import callerdesk, payments_safety, security_watch
from ..crypto import decrypt_text, encrypt_text, new_totp_secret, totp_match, totp_uri
from ..schemas import (AdminReauth, AstrologerEdit, BlockToggle, PasswordChange, PayoutDecision, RefundRequest, StatusChange,
                       HoroscopesIn, TestimonialIn, TicketCreate, TicketReply, TwoFactorDisable, TwoFactorEnable, WalletAdjust, astrologer_out, consultation_out, iso, user_out)
from ..security import client_ip, limiter, create_token, current_user, hash_password, password_problem, require_elevated, require_role, revoke_all_sessions, verify_password
from ..services import DEFAULT_SETTINGS, read_document, all_settings, audit, clean_setting, finish_consultation, post_wallet, redact_contacts, refund_consultation, set_setting
from .consultations import broadcast_state

router = APIRouter(prefix="/admin", tags=["admin"])
admin_only = require_role("admin")
elevated_admin = require_elevated()  # password re-confirmed within the last few minutes


@router.get("/stats")
def stats(admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    today = utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
    week = today - timedelta(days=7)
    month = today - timedelta(days=30)

    def messages(channel, since):
        n, cost = db.query(func.count(SentMessage.id), func.coalesce(func.sum(SentMessage.cost_paise), 0)).filter(
            SentMessage.channel == channel, SentMessage.created_at >= since).one()
        return int(n), int(cost)

    sms_today, sms_today_cost = messages("sms", today)
    sms_month, sms_month_cost = messages("sms", month)
    email_month, _ = messages("email", month)

    def revenue(since):
        return db.query(func.coalesce(func.sum(Consultation.amount_paise), 0)).filter(
            Consultation.status == "ended", Consultation.refunded.is_(False), Consultation.ended_at >= since).scalar()

    def commission(since):
        return db.query(func.coalesce(func.sum(Consultation.amount_paise - Consultation.astrologer_share_paise), 0)).filter(
            Consultation.status == "ended", Consultation.refunded.is_(False), Consultation.ended_at >= since).scalar()

    return {
        "customers": db.query(User).filter_by(role="customer").count(),
        "astrologers_approved": db.query(Astrologer).filter_by(status="approved").count(),
        "astrologers_pending": db.query(Astrologer).filter_by(status="pending").count(),
        "astrologers_online": db.query(Astrologer).filter_by(status="approved", is_online=True).count(),
        "live_sessions": db.query(Consultation).filter_by(status="active").count(),
        "revenue_today_paise": revenue(today),
        "revenue_week_paise": revenue(week),
        "commission_week_paise": commission(week),
        "recharges_week_paise": db.query(func.coalesce(func.sum(WalletTxn.amount_paise), 0)).filter(
            WalletTxn.kind == "recharge", WalletTxn.created_at >= week).scalar(),
        "open_tickets": db.query(Ticket).filter_by(status="open").count(),
        "pending_payouts": db.query(Payout).filter_by(status="requested").count(),
        "security_alarms_open": db.query(SecurityAlarm).filter(SecurityAlarm.resolved_at.is_(None)).count(),
        "safety_open": db.query(SafetyReport).filter(SafetyReport.status != "resolved").count(),
        "sos_open": db.query(SafetyReport).filter(SafetyReport.status != "resolved", SafetyReport.kind == "sos").count(),
        # Login codes really handed to a provider (codes shown on screen in demo mode are not counted).
        "sms_today": sms_today,
        "sms_today_cost_paise": sms_today_cost,
        "sms_month": sms_month,
        "sms_month_cost_paise": sms_month_cost,
        "email_month": email_month,
    }


# ---- Astrologers ----
def _admin_astro(a: Astrologer) -> dict:
    """The admin sees bank numbers masked; the full number is one audited click away (GET .../bank)."""
    out = astrologer_out(a, private=True)
    out["bank_account"] = masked_bank(a)
    out["kyc_id_number"] = masked_kyc(a)
    out["bank_recently_changed"] = payments_safety.bank_recently_changed(a)
    if settings.telephony_provider == "callerdesk":
        out["callerdesk_state"] = a.callerdesk_state or ""
        out["callerdesk_member_id"] = a.callerdesk_member_id or ""
    return out


@router.get("/astrologers")
def astrologers(status: str = "", admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    q = db.query(Astrologer)
    if status:
        q = q.filter(Astrologer.status == status)
    return [_admin_astro(a) for a in q.order_by(Astrologer.id.desc()).all()]


@router.post("/astrologers/{aid}/status")
def set_astrologer_status(aid: int, body: StatusChange, tasks: BackgroundTasks, admin: User = Depends(elevated_admin),
                          db: Session = Depends(get_db)):
    a = db.get(Astrologer, aid)
    if not a:
        raise HTTPException(404, "Not found")
    a.status = body.status
    if body.status != "approved":
        a.is_online = False
    audit(db, admin, "astrologer.status", astrologer_id=aid, status=body.status, note=body.note)
    db.commit()
    message = {"approved": ("You're approved", "Go online to start receiving chat and call requests."),
               "rejected": ("Profile needs changes", body.note or "Please review your details and resubmit."),
               "suspended": ("Account suspended", "Contact AstroPower24 support for details.")}.get(body.status)
    if message:
        push(db, [a.user_id], *message, "/astro/profile")
    if callerdesk.configured() and settings.telephony_provider == "callerdesk":
        tasks.add_task(callerdesk.sync_member_later, a.id)  # approved = CallerDesk agent; anything else = inactive
    return _admin_astro(a)


@router.post("/astrologers/{aid}/callerdesk-sync")
def callerdesk_sync(aid: int, admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    """Retry button: make this astrologer's CallerDesk agent match their status now."""
    a = db.get(Astrologer, aid)
    if not a:
        raise HTTPException(404, "Not found")
    if not (callerdesk.configured() and settings.telephony_provider == "callerdesk"):
        raise HTTPException(400, "Phone calls through CallerDesk are not switched on")
    callerdesk.sync_member(db, a)
    audit(db, admin, "astrologer.callerdesk_retry", astrologer_id=aid, state=a.callerdesk_state)
    db.commit()
    return _admin_astro(a)


@router.post("/callerdesk/sync-all")
def callerdesk_sync_all(admin: User = Depends(elevated_admin), db: Session = Depends(get_db)):
    """One-time setup (and repair): every approved astrologer becomes an agent, suspended ones are switched off."""
    if not (callerdesk.configured() and settings.telephony_provider == "callerdesk"):
        raise HTTPException(400, "Phone calls through CallerDesk are not switched on")
    counts: dict[str, int] = {}
    for a in db.query(Astrologer).filter(Astrologer.status.in_(("approved", "suspended"))).order_by(Astrologer.id).all():
        state = callerdesk.sync_member(db, a).split(":")[0] or "none"
        counts[state] = counts.get(state, 0) + 1
        db.commit()
    audit(db, admin, "astrologer.callerdesk_sync_all", **counts)
    db.commit()
    return counts


@router.patch("/astrologers/{aid}")
def edit_astrologer(aid: int, body: AstrologerEdit, admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    a = db.get(Astrologer, aid)
    if not a:
        raise HTTPException(404, "Not found")
    changes = body.model_dump(exclude_unset=True, exclude_none=True)
    for k, v in changes.items():
        setattr(a, k, v)
    audit(db, admin, "astrologer.edit", astrologer_id=aid, fields=list(changes))
    db.commit()
    return _admin_astro(a)


@router.get("/astrologers/{aid}/kyc-document")
def kyc_document(aid: int, admin: User = Depends(elevated_admin), db: Session = Depends(get_db)):
    a = db.get(Astrologer, aid)
    if not a or not a.kyc_document or not os.path.exists(a.kyc_document):
        raise HTTPException(404, "No document uploaded")
    data, media_type = read_document(a.kyc_document)
    # Every look at an ID document is recorded, so access can be reviewed later.
    audit(db, admin, "kyc.viewed", astrologer_id=aid)
    db.commit()
    # Served inline to the admin only; nginx must never expose the uploads folder directly.
    return Response(data, media_type=media_type, headers={"Content-Disposition": "inline", "Cache-Control": "no-store", "Content-Security-Policy": "sandbox"})


KYC_LINK_TTL = 300


def _kyc_sig(aid: int, admin_id: int, exp: int) -> str:
    return hmac.new(settings.jwt_secret.encode(), f"kyc:{aid}:{admin_id}:{exp}".encode(), hashlib.sha256).hexdigest()


@router.post("/astrologers/{aid}/kyc-document/link")
def kyc_document_link(aid: int, request: Request, admin: User = Depends(elevated_admin), db: Session = Depends(get_db)):
    """A link that opens the ID document in a browser for 5 minutes (the phone's browser can't send our sign-in header)."""
    a = db.get(Astrologer, aid)
    if not a or not a.kyc_document or not os.path.exists(a.kyc_document):
        raise HTTPException(404, "No document uploaded")
    exp = int(time.time()) + KYC_LINK_TTL
    return {"url": str(request.url_for("kyc_document_view", aid=aid)) + f"?admin={admin.id}&exp={exp}&sig={_kyc_sig(aid, admin.id, exp)}"}


@router.get("/astrologers/{aid}/kyc-document/view")
def kyc_document_view(aid: int, admin: int, exp: int, sig: str, db: Session = Depends(get_db)):
    if exp < time.time() or not hmac.compare_digest(sig, _kyc_sig(aid, admin, exp)):
        raise HTTPException(403, "This link has expired. Open it again from the app.")
    actor = db.get(User, admin)
    a = db.get(Astrologer, aid)
    if not actor or actor.role != "admin" or not a or not a.kyc_document or not os.path.exists(a.kyc_document):
        raise HTTPException(404, "No document uploaded")
    data, media_type = read_document(a.kyc_document)
    audit(db, actor, "kyc.viewed", astrologer_id=aid)
    db.commit()
    return Response(data, media_type=media_type, headers={"Content-Disposition": "inline", "Cache-Control": "no-store", "Content-Security-Policy": "sandbox"})


@router.get("/astrologers/{aid}")
def astrologer_detail(aid: int, admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    a = db.get(Astrologer, aid)
    if not a:
        raise HTTPException(404, "Not found")
    sessions = db.query(Consultation).filter_by(astrologer_id=aid).order_by(Consultation.created_at.desc(), Consultation.id.desc()).limit(20).all()
    pays = db.query(Payout).filter_by(astrologer_id=aid).order_by(Payout.created_at.desc(), Payout.id.desc()).limit(20).all()
    return {**_admin_astro(a), "phone": a.user.phone, "email": a.user.email, "joined_at": iso(a.created_at),
            "sessions": [consultation_out(c, admin) for c in sessions],
            "payouts": [{"id": p.id, "amount_paise": p.amount_paise, "status": p.status, "created_at": iso(p.created_at)} for p in pays]}


@router.get("/astrologers/{aid}/bank")
def reveal_bank(aid: int, admin: User = Depends(elevated_admin), db: Session = Depends(get_db)):
    """The full account number for making a transfer. Every look is in the activity log."""
    a = db.get(Astrologer, aid)
    if not a:
        raise HTTPException(404, "Not found")
    audit(db, admin, "bank.viewed", astrologer_id=aid)
    db.commit()
    return {"bank_account": bank_number(a), "bank_ifsc": a.bank_ifsc, "bank_changed_at": iso(a.bank_changed_at),
            "bank_recently_changed": payments_safety.bank_recently_changed(a)}


# ---- Payment safety: limits, webhook health, reconciliation and the ledger check ----
@router.get("/payments/safety")
def payments_safety_status(admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    day = utcnow() - timedelta(hours=24)
    waiting_since = utcnow() - timedelta(minutes=payments_safety.RECONCILE_AFTER_MINUTES)
    waiting_until = utcnow() - timedelta(hours=payments_safety.RECONCILE_WITHIN_HOURS)
    count_action = lambda action: db.query(func.count(AuditLog.id)).filter(AuditLog.action == action, AuditLog.created_at >= day).scalar() or 0
    return {
        "provider": "razorpay" if settings.razorpay_key_id else "mock",
        "live_keys": settings.razorpay_key_id.startswith("rzp_live"),
        "webhook_configured": bool(settings.razorpay_webhook_secret),
        "events_24h": db.query(func.count(PaymentEvent.id)).filter(PaymentEvent.created_at >= day).scalar() or 0,
        "rejected_24h": count_action("payment.webhook_rejected"),
        "blocked_24h": count_action("payment.limit_blocked"),
        "failed_24h": count_action("payment.failed"),
        "orders_waiting": db.query(func.count(PaymentOrder.id)).filter(PaymentOrder.status == "created", PaymentOrder.created_at <= waiting_since,
                                                                      PaymentOrder.created_at >= waiting_until).scalar() or 0,
        "experts_in_cooling": db.query(func.count(Astrologer.id)).filter(
            Astrologer.bank_changed_at >= utcnow() - timedelta(hours=payments_safety.BANK_COOLING_HOURS)).scalar() or 0,
        "cooling_hours": payments_safety.BANK_COOLING_HOURS,
        "limits": payments_safety.recharge_limits(db),
        "last_check": payments_safety.last_report(),
    }


@router.post("/payments/check")
def payments_check(admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    """Run the reconciliation and the ledger check now (they also run every 30 minutes)."""
    report = payments_safety.run_safety_checks(db)
    audit(db, admin, "payments.check", credited=report["reconciliation"]["credited"], problems=report["integrity"]["problem_count"])
    db.commit()
    return report


@router.get("/astrologers/{aid}/kyc-number")
def reveal_kyc_number(aid: int, admin: User = Depends(elevated_admin), db: Session = Depends(get_db)):
    """The full government ID number, for checking against the uploaded document. Every look is logged."""
    a = db.get(Astrologer, aid)
    if not a:
        raise HTTPException(404, "Not found")
    audit(db, admin, "kyc.number_viewed", astrologer_id=aid)
    db.commit()
    return {"kyc_id_type": a.kyc_id_type, "kyc_id_number": kyc_number(a)}


# ---- Step-up: confirm the password (and code) again before money, access or identity actions ----
@router.post("/reauth")
def reauth(body: AdminReauth, request: Request, admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    ip = client_ip(request)
    limiter.check(f"reauth-acct:{admin.id}", 8, 900)
    ok = verify_password(body.password, admin.password_hash)
    if ok and admin.totp_secret:
        step = totp_match(decrypt_text(admin.totp_secret), body.code)
        ok = step is not None and (admin.totp_last_step is None or step > admin.totp_last_step)
        if ok:
            admin.totp_last_step = step
    if not ok:
        audit(db, admin, "admin.reauth_failed", ip=ip)
        db.commit()
        raise HTTPException(401, "Wrong password or code" if admin.totp_secret else "Wrong password")
    admin.elevated_until = utcnow() + timedelta(minutes=10)
    audit(db, admin, "admin.reauth", ip=ip)
    db.commit()
    return {"elevated_until": iso(admin.elevated_until), "two_factor": bool(admin.totp_secret)}


# ---- Security centre: alarms, live metrics, posture and the sealed activity log ----
@router.get("/security")
def security_overview(admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    now = utcnow()
    day = now - timedelta(hours=24)
    count_action = lambda action, since: db.query(func.count(AuditLog.id)).filter(AuditLog.action == action, AuditLog.created_at >= since).scalar() or 0
    open_alarms = db.query(SecurityAlarm).filter(SecurityAlarm.resolved_at.is_(None)).order_by(SecurityAlarm.opened_at.desc()).all()
    recent = (db.query(SecurityAlarm).filter(SecurityAlarm.resolved_at.isnot(None), SecurityAlarm.opened_at >= now - timedelta(days=7))
              .order_by(SecurityAlarm.opened_at.desc()).limit(20).all())
    return {
        "alarms": [security_watch.alarm_out(a) for a in open_alarms],
        "recent": [security_watch.alarm_out(a) for a in recent],
        "metrics": {
            "errors_5m": security_watch.errors_in(300), "throttled_5m": security_watch.throttles_in(300),
            "errors_1h": security_watch.errors_in(3600), "throttled_1h": security_watch.throttles_in(3600),
            "failed_admin_logins_24h": count_action("admin.login_failed", day), "login_codes_24h": count_action("auth.otp_sent", day),
            "webhook_rejected_24h": count_action("payment.webhook_rejected", day), "recharges_blocked_24h": count_action("payment.limit_blocked", day),
            "crashes_24h": count_action("app.crash", day), "reauth_failed_24h": count_action("admin.reauth_failed", day),
            "bank_changes_24h": count_action("bank.changed", day),
        },
        "recent_errors": security_watch.recent_errors(10),
        "rules": [{"kind": k, "title": t, "threshold": th, "window_minutes": m} for k, t, _, th, m in security_watch.RULES],
        "posture": security_watch.posture(db),
        "audit_chain": security_watch.last_chain(),
        "last_tick": security_watch.last_tick(),
        "elevated_until": iso(admin.elevated_until) if admin.elevated_until and admin.elevated_until > now else None,
    }


@router.post("/security/check")
def security_check(admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    """Run the watchdog, seal the activity log and verify its chain right now."""
    tick = security_watch.run_security_tick(db)
    sealed = security_watch.seal_audit_log(db)
    chain = security_watch.verify_audit_chain(db)
    audit(db, admin, "security.check", opened=len(tick["opened"]), sealed=sealed, chain_ok=chain["ok"])
    db.commit()
    return {"tick": tick, "sealed": sealed, "audit_chain": chain, "posture": security_watch.posture(db)}


@router.post("/security/alarms/{alarm_id}/resolve")
def resolve_alarm(alarm_id: int, admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    a = db.get(SecurityAlarm, alarm_id)
    if not a or a.resolved_at:
        raise HTTPException(409, "This alarm is already resolved")
    a.resolved_at, a.resolved_by, a.note = utcnow(), admin.id, "resolved by admin"
    audit(db, admin, "security.alarm_resolved", kind=a.kind, title=a.title, alarm_id=a.id)
    db.commit()
    return security_watch.alarm_out(a)


# ---- Customers ----
USER_SORTS = ("newest", "balance", "spend", "sessions", "name")


@router.get("/users")
def users(q: str = "", sort: str = "newest", only: str = "", admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    """Customers with lifetime spend and session count; `sort` and `only` (blocked | balance | inactive) narrow the list."""
    spent = db.query(Consultation.customer_id.label("cid"), func.count(Consultation.id).label("n"),
                     func.coalesce(func.sum(Consultation.amount_paise), 0).label("spend")).filter(
        Consultation.status == "ended", Consultation.refunded.is_(False)).group_by(Consultation.customer_id).subquery()
    query = db.query(User, func.coalesce(spent.c.n, 0), func.coalesce(spent.c.spend, 0)).outerjoin(spent, spent.c.cid == User.id).filter(User.role == "customer")
    if q:
        like = f"%{q}%"
        query = query.filter((User.name.ilike(like)) | (User.phone.ilike(like)) | (User.email.ilike(like)))
    if only == "blocked":
        query = query.filter(User.is_blocked.is_(True))
    elif only == "balance":
        query = query.filter(User.wallet_paise > 0)
    elif only == "inactive":
        query = query.filter(spent.c.n.is_(None))
    order = {"balance": (User.wallet_paise.desc(),), "spend": (spent.c.spend.desc().nulls_last(),), "sessions": (spent.c.n.desc().nulls_last(),),
             "name": (User.name.asc(),)}.get(sort, (User.created_at.desc(),))
    return [{**user_out(u), "is_blocked": u.is_blocked, "created_at": iso(u.created_at), "sessions": int(n), "spend_paise": int(spend)}
            for u, n, spend in query.order_by(*order, User.id.desc()).limit(200).all()]


@router.get("/users/{uid}")
def user_detail(uid: int, admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    u = db.get(User, uid)
    if not u or u.role != "customer":
        raise HTTPException(404, "Not found")
    txns = db.query(WalletTxn).filter_by(user_id=uid).order_by(WalletTxn.created_at.desc(), WalletTxn.id.desc()).limit(30).all()
    sessions = db.query(Consultation).filter_by(customer_id=uid).order_by(Consultation.created_at.desc(), Consultation.id.desc()).limit(20).all()
    return {**user_out(u), "is_blocked": u.is_blocked, "created_at": iso(u.created_at),
            "transactions": [{"id": t.id, "amount_paise": t.amount_paise, "kind": t.kind, "description": t.description,
                              "created_at": iso(t.created_at)} for t in txns],
            "sessions": [consultation_out(c, admin) for c in sessions]}


@router.post("/users/{uid}/delete")
def admin_delete_user(uid: int, request: Request, admin: User = Depends(elevated_admin), db: Session = Depends(get_db)):
    """Carry out a confirmed deletion request (e.g. from the public deletion page): the same erase as in-app deletion."""
    u = db.get(User, uid)
    if not u or u.role == "admin":
        raise HTTPException(404, "User not found")
    from ..services import delete_account
    delete_account(db, u)
    for t in db.query(Ticket).filter(Ticket.user_id == uid, Ticket.status == "open"):
        t.status, t.admin_reply = "resolved", "Account deleted as requested."
    audit(db, admin, "account.deleted_by_admin", user_id=uid, ip=client_ip(request))
    db.commit()
    return {"ok": True}


@router.post("/users/{uid}/block")
def block_user(uid: int, body: BlockToggle, admin: User = Depends(elevated_admin), db: Session = Depends(get_db)):
    u = db.get(User, uid)
    if not u or u.role == "admin":
        raise HTTPException(400, "Invalid user")
    u.is_blocked = body.blocked
    if body.blocked:
        revoke_all_sessions(u)  # their open sessions stop working right away, not at the next sign-in
        db.query(PushToken).filter_by(user_id=u.id).delete()
        if u.astrologer:
            u.astrologer.is_online = False
    audit(db, admin, "user.block", user_id=uid, blocked=u.is_blocked)
    db.commit()
    return {"is_blocked": u.is_blocked}


@router.post("/users/{uid}/wallet-adjust")
def wallet_adjust(uid: int, body: WalletAdjust, admin: User = Depends(elevated_admin), db: Session = Depends(get_db)):
    u = db.get(User, uid)
    reason = body.reason.strip()
    if not u or u.role != "customer" or not body.amount_paise or not reason:
        raise HTTPException(400, "Amount and reason are required")
    post_wallet(db, u, body.amount_paise, "adjustment", f"Admin adjustment: {reason}")
    audit(db, admin, "wallet.adjust", user_id=uid, amount_paise=body.amount_paise, reason=reason)
    db.commit()
    return {"balance_paise": u.wallet_paise}


# ---- Sessions ----
@router.get("/consultations")
def consultations(status: str = "", kind: str = "", q: str = "", days: int = 0, refunded: int = 0,
                  admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    """Sessions, newest first. `q` matches the customer or expert name; `days` limits how far back; `refunded=1` shows refunds only."""
    rows = db.query(Consultation)
    if status:
        rows = rows.filter(Consultation.status == status)
    if kind in ("chat", "call"):
        rows = rows.filter(Consultation.kind == kind)
    if refunded:
        rows = rows.filter(Consultation.refunded.is_(True))
    if days:
        rows = rows.filter(Consultation.requested_at >= utcnow() - timedelta(days=max(1, min(days, 3650))))
    q = q.strip()
    if q:
        like = f"%{q}%"
        rows = rows.join(User, User.id == Consultation.customer_id).join(Astrologer, Astrologer.id == Consultation.astrologer_id).filter(
            (User.name.ilike(like)) | (User.phone.ilike(like)) | (Astrologer.display_name.ilike(like)))
    return [consultation_out(c, admin) for c in rows.order_by(Consultation.created_at.desc(), Consultation.id.desc()).limit(200).all()]


@router.post("/consultations/{cid}/end")
def force_end(cid: int, admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    c = db.get(Consultation, cid)
    if not c or c.status not in ("connecting", "active"):
        raise HTTPException(409, "Not active")
    finish_consultation(db, c, "ended by admin", actor=admin)
    audit(db, admin, "consultation.force_end", consultation_id=cid)
    db.commit()
    broadcast_state(c)
    return consultation_out(c, admin)


@router.post("/consultations/{cid}/refund")
def refund(cid: int, body: RefundRequest, admin: User = Depends(elevated_admin), db: Session = Depends(get_db)):
    c = db.get(Consultation, cid, with_for_update=True)  # two admins clicking Refund at once get one refund
    if not c:
        raise HTTPException(404, "Not found")
    refund_consultation(db, c, admin, body.note)
    db.commit()
    push(db, [c.customer_id], "Refund added to your wallet", f"₹{c.amount_paise / 100:.2f} for consultation #{c.id}.", "/wallet")
    email_notice(c.customer.email, "Refund added to your AstroPower24 wallet",
                 f"₹{c.amount_paise / 100:.2f} for consultation #{c.id} with {c.astrologer.display_name} has been "
                 "returned to your wallet. Open Wallet in the app to see your balance.")
    return consultation_out(c, admin)


# ---- Payouts ----
@router.get("/payouts")
def payouts(admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    rows = db.query(Payout).order_by(Payout.created_at.desc(), Payout.id.desc()).limit(200).all()
    return [{"id": p.id, "astrologer": p.astrologer.display_name, "astrologer_id": p.astrologer_id,
             "bank_account": masked_bank(p.astrologer), "bank_ifsc": p.astrologer.bank_ifsc,
             "bank_recently_changed": payments_safety.bank_recently_changed(p.astrologer),
             "amount_paise": p.amount_paise, "status": p.status, "note": p.note,
             "created_at": iso(p.created_at)} for p in rows]


@router.post("/payouts/{pid}")
def process_payout(pid: int, body: PayoutDecision, admin: User = Depends(elevated_admin), db: Session = Depends(get_db)):
    claimed = db.execute(update(Payout).where(Payout.id == pid, Payout.status == "requested")
                         .values(status=body.status).execution_options(synchronize_session=False)).rowcount
    p = db.get(Payout, pid)
    if not p or not claimed:
        raise HTTPException(409, "This payout has already been processed")
    db.refresh(p)
    p.note, p.processed_at = body.note, utcnow()
    if body.status == "paid":
        a = p.astrologer
        db.refresh(a)
        if a.earnings_paise - a.paid_out_paise < p.amount_paise:
            db.rollback()
            raise HTTPException(409, "This payout is more than the astrologer's unpaid earnings (a refund may have reduced them). Reject it instead.")
        db.execute(update(Astrologer).where(Astrologer.id == a.id).values(paid_out_paise=Astrologer.paid_out_paise + p.amount_paise)
                   .execution_options(synchronize_session=False))
        db.expire(a, ["paid_out_paise"])
    audit(db, admin, "payout." + body.status, payout_id=pid, amount_paise=p.amount_paise)
    db.commit()
    amount = f"₹{p.amount_paise / 100:.2f}"
    if body.status == "paid":
        push(db, [p.astrologer.user_id], "Payout sent", f"{amount} is on its way to your bank.", "/astro/earnings")
        email_notice(p.astrologer.user.email, f"Payout of {amount} sent",
                     f"{amount} has been transferred to your bank account ending {bank_number(p.astrologer)[-4:]}. "
                     "It usually arrives within one working day. Details are under Earnings in the app.")
    else:
        push(db, [p.astrologer.user_id], "Payout not approved", body.note or f"Your {amount} request was not approved.", "/astro/earnings")
        email_notice(p.astrologer.user.email, f"Payout request of {amount} not approved",
                     (body.note or "Your request was not approved.") + " The amount stays in your available balance. "
                     "Contact support from the app if you have questions.")
    return {"ok": True}


# ---- Settings ----
@router.get("/settings")
def get_settings(admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    return all_settings(db)


@router.put("/settings")
def put_settings(payload: dict, admin: User = Depends(elevated_admin), db: Session = Depends(get_db)):
    current = all_settings(db)
    cleaned = {k: clean_setting(k, v) for k, v in payload.items() if k in DEFAULT_SETTINGS}
    changed = {k: v for k, v in cleaned.items() if v != current[k]}
    for k, v in changed.items():
        set_setting(db, k, v)
    if changed:
        audit(db, admin, "settings.update", **changed)
    db.commit()
    return all_settings(db)


# ---- Support tickets ----
@router.get("/tickets")
def tickets(admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    rows = db.query(Ticket).order_by(Ticket.status.desc(), Ticket.refund_requested.desc(), Ticket.created_at.desc(), Ticket.id.desc()).limit(200).all()
    return [ticket_out(t, db) for t in rows]


@router.post("/tickets/{tid}/reply")
def reply_ticket(tid: int, body: TicketReply, admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    t = db.get(Ticket, tid)
    if not t:
        raise HTTPException(404, "Not found")
    t.admin_reply = body.reply
    t.status = "resolved" if body.resolve else "open"
    audit(db, admin, "ticket.reply", ticket_id=tid, resolved=body.resolve)
    push(db, [t.user_id], "Support replied", t.subject, "/support")
    email_notice(t.user.email, f"Re: {t.subject}", f"Our team replied to your ticket #{t.id}:\n\n{body.reply}")
    db.commit()
    return ticket_out(t, db)


# ---- Payment history (Razorpay orders) ----
PAYMENT_STATUSES = ("paid", "failed", "created")
ABANDONED_AFTER = timedelta(hours=1)  # an order nobody paid within this is shown as abandoned


def _payment_status(o: PaymentOrder, now) -> str:
    if o.status == "created" and now - o.created_at > ABANDONED_AFTER:
        return "abandoned"
    return o.status


def _payments_query(db: Session, status: str, q: str, days: int):
    rows = db.query(PaymentOrder, User).join(User, User.id == PaymentOrder.user_id)
    if days:
        rows = rows.filter(PaymentOrder.created_at >= utcnow() - timedelta(days=days))
    if status in ("paid", "failed"):
        rows = rows.filter(PaymentOrder.status == status)
    elif status in ("created", "abandoned"):
        rows = rows.filter(PaymentOrder.status == "created")
    q = q.strip()
    if q:
        like = f"%{q}%"
        rows = rows.filter((PaymentOrder.provider_order_id.ilike(like)) | (PaymentOrder.provider_payment_id.ilike(like))
                           | (User.name.ilike(like)) | (User.phone.ilike(like)) | (User.email.ilike(like)))
    return rows.order_by(PaymentOrder.created_at.desc(), PaymentOrder.id.desc())


def _payment_out(o: PaymentOrder, u: User, now) -> dict:
    payable = o.payable_paise or o.amount_paise
    return {"id": o.id, "provider": o.provider, "order_id": o.provider_order_id, "payment_id": o.provider_payment_id,
            "amount_paise": o.amount_paise, "payable_paise": payable, "gst_paise": payable - o.amount_paise,
            "status": _payment_status(o, now), "failure_reason": o.failure_reason or "",
            "customer": {"id": u.id, "name": u.name, "contact": u.phone or u.email},
            "created_at": iso(o.created_at)}


@router.get("/payments")
def payments(status: str = "", q: str = "", days: int = 30, admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    """Every wallet recharge attempt with its Razorpay IDs, what the customer paid, GST and the outcome."""
    days = max(0, min(days, 3650))
    now = utcnow()
    rows = _payments_query(db, status, q, days).limit(500).all()
    if status == "abandoned":
        rows = [(o, u) for o, u in rows if _payment_status(o, now) == "abandoned"]
    elif status == "created":
        rows = [(o, u) for o, u in rows if _payment_status(o, now) == "created"]
    # Totals for the chosen period ignore the status filter and search, so they always describe the whole period.
    period = db.query(PaymentOrder)
    if days:
        period = period.filter(PaymentOrder.created_at >= now - timedelta(days=days))
    paid = period.filter(PaymentOrder.status == "paid")
    totals = {
        "paid_count": paid.count(),
        "paid_paise": int(paid.with_entities(func.coalesce(func.sum(func.coalesce(PaymentOrder.payable_paise, PaymentOrder.amount_paise)), 0)).scalar()),
        "wallet_paise": int(paid.with_entities(func.coalesce(func.sum(PaymentOrder.amount_paise), 0)).scalar()),
        "failed_count": period.filter(PaymentOrder.status == "failed").count(),
        "abandoned_count": period.filter(PaymentOrder.status == "created", PaymentOrder.created_at < now - ABANDONED_AFTER).count(),
    }
    totals["gst_paise"] = totals["paid_paise"] - totals["wallet_paise"]
    return {"days": days, "totals": totals, "rows": [_payment_out(o, u, now) for o, u in rows],
            "live": settings.razorpay_key_id.startswith("rzp_live_"), "configured": bool(settings.razorpay_key_id)}


@router.get("/payments.csv")
def payments_csv(status: str = "", q: str = "", days: int = 30, admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    """The same list for the accountant: one row per attempt, amounts in rupees."""
    import csv
    import io
    days = max(0, min(days, 3650))
    now = utcnow()
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["Date (UTC)", "Status", "Customer", "Contact", "Razorpay order", "Razorpay payment", "Wallet credit (Rs)", "GST (Rs)", "Paid (Rs)", "Failure reason"])
    for o, u in _payments_query(db, status, q, days).limit(5000).all():
        payable = o.payable_paise or o.amount_paise
        w.writerow([o.created_at.strftime("%Y-%m-%d %H:%M"), _payment_status(o, now), u.name, u.phone or u.email, o.provider_order_id,
                    o.provider_payment_id or "", f"{o.amount_paise / 100:.2f}", f"{(payable - o.amount_paise) / 100:.2f}", f"{payable / 100:.2f}",
                    o.failure_reason or ""])
    audit(db, admin, "payments.export", days=days, status=status or "all")
    db.commit()
    return Response(out.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="astropower24-payments-{now:%Y%m%d}.csv"', "Cache-Control": "no-store"})


@router.get("/audit")
def audit_log(admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    rows = db.query(AuditLog).order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).limit(200).all()
    names = {u.id: u.name or u.email or u.phone for u in db.query(User).filter(User.id.in_({r.actor_id for r in rows if r.actor_id}))}
    return [{"id": r.id, "actor_id": r.actor_id, "actor": names.get(r.actor_id, "System"), "action": r.action,
             "detail": r.detail, "created_at": iso(r.created_at)} for r in rows]


@router.post("/password")
def change_password(body: PasswordChange, admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    limiter.check(f"pw-acct:{admin.id}", 8, 900)  # a stolen session can't guess the password here
    if not verify_password(body.current, admin.password_hash):
        raise HTTPException(400, "Current password is incorrect")
    problem = password_problem(body.new)
    if problem or body.new == body.current:
        raise HTTPException(400, problem or "Choose a password you haven't used before")
    admin.password_hash = hash_password(body.new)
    # Every other device is signed out; this one gets a fresh token so the admin can carry on.
    revoke_all_sessions(admin)
    audit(db, admin, "admin.password_changed")
    db.commit()
    return {"ok": True, "token": create_token(admin)}


# ---- Daily horoscopes written by the team ----
@router.get("/horoscopes")
def get_horoscopes(day: str = "", admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    d = date.fromisoformat(day) if day else horoscope.today_ist()
    return {"day": d.isoformat(), "signs": [horoscope.for_sign(db, s, d) for s in horoscope.SIGNS]}


@router.put("/horoscopes")
def put_horoscopes(payload: HoroscopesIn, admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    for sign, text in payload.texts.items():
        if sign not in horoscope.SIGNS:
            raise HTTPException(400, f"Unknown sign {sign}")
        row = db.query(DailyHoroscope).filter_by(day=payload.day, sign=sign).first()
        if text.strip():
            if row:
                row.text, row.updated_at = text.strip(), utcnow()
            else:
                db.add(DailyHoroscope(day=payload.day, sign=sign, text=text.strip()))
        elif row:
            db.delete(row)  # empty = go back to the built-in guidance
    audit(db, admin, "horoscope.update", day=payload.day, signs=[k for k, v in payload.texts.items() if v.strip()])
    db.commit()
    return get_horoscopes(payload.day, admin, db)


# ---- Two-step sign-in for admins ----
@router.get("/2fa")
def two_factor_status(admin: User = Depends(admin_only)):
    return {"enabled": bool(admin.totp_secret)}


@router.post("/2fa/setup")
def two_factor_setup(admin: User = Depends(admin_only)):
    """A fresh secret for the admin to add to their authenticator app. Nothing is saved until /2fa/enable."""
    secret = new_totp_secret()
    return {"secret": secret, "uri": totp_uri(secret, admin.email or "admin")}


@router.post("/2fa/enable")
def two_factor_enable(body: TwoFactorEnable, admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    limiter.check(f"pw-acct:{admin.id}", 8, 900)  # a stolen session can't guess the password here
    if admin.totp_secret:
        raise HTTPException(409, "Two-step sign-in is already on. Turn it off first (that needs the current code).")
    if not verify_password(body.password, admin.password_hash):
        raise HTTPException(400, "Password is incorrect")
    step = totp_match(body.secret, body.code)
    if step is None:
        raise HTTPException(400, "That code doesn't match. Check the time on your phone and try the current code.")
    admin.totp_secret, admin.totp_last_step = encrypt_text(body.secret), step
    revoke_all_sessions(admin)  # sessions opened without the second step end now
    audit(db, admin, "admin.2fa_enabled")
    db.commit()
    return {"enabled": True, "token": create_token(admin)}


@router.post("/2fa/disable")
def two_factor_disable(body: TwoFactorDisable, admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    limiter.check(f"pw-acct:{admin.id}", 8, 900)  # a stolen session can't guess the password here
    if not admin.totp_secret:
        return {"enabled": False}
    if not verify_password(body.password, admin.password_hash) or totp_match(decrypt_text(admin.totp_secret), body.code) is None:
        raise HTTPException(400, "Password or code is incorrect")
    admin.totp_secret, admin.totp_last_step = None, None
    audit(db, admin, "admin.2fa_disabled")
    db.commit()
    return {"enabled": False}


def ticket_out(t: Ticket, db: Session | None = None) -> dict:
    c = db.get(Consultation, t.consultation_id) if db is not None and t.consultation_id else None
    return {"id": t.id, "subject": t.subject, "message": t.message, "status": t.status,
            "admin_reply": t.admin_reply, "consultation_id": t.consultation_id, "refund_requested": bool(t.refund_requested),
            "consultation": {"amount_paise": c.amount_paise, "refunded": c.refunded, "astrologer": c.astrologer.display_name} if c else None,
            "user": {"id": t.user.id, "name": t.user.name, "phone": t.user.phone, "role": t.user.role},
            "created_at": iso(t.created_at)}


# Customer/astrologer side of support tickets
support_router = APIRouter(prefix="/support", tags=["support"])


@support_router.get("/tickets")
def my_tickets(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return [ticket_out(t, db) for t in db.query(Ticket).filter_by(user_id=user.id).order_by(Ticket.created_at.desc(), Ticket.id.desc()).all()]


@support_router.post("/tickets")
def create_ticket(body: TicketCreate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if body.consultation_id is not None:
        c = db.get(Consultation, body.consultation_id)
        if not c or c.customer_id != user.id:
            raise HTTPException(404, "Consultation not found")
        if body.refund_requested:
            # Refund requests: within 24 hours of a paid session, once per session; the team answers within 48 hours.
            if c.status != "ended" or not c.amount_paise or c.refunded:
                raise HTTPException(400, "There is nothing to refund for this consultation")
            if (utcnow() - c.ended_at).total_seconds() > 24 * 3600:
                raise HTTPException(400, "Refunds can be requested within 24 hours of the consultation")
            if db.query(Ticket).filter_by(consultation_id=c.id, refund_requested=True).first():
                raise HTTPException(409, "You have already asked for a refund for this consultation")
    elif body.refund_requested:
        raise HTTPException(400, "Choose the consultation you want refunded")
    t = Ticket(user_id=user.id, subject=body.subject, message=body.message, consultation_id=body.consultation_id,
               refund_requested=body.refund_requested)
    db.add(t)
    db.flush()
    audit(db, user, "ticket.created", user_id=user.id, ticket_id=t.id, consultation_id=body.consultation_id,
          refund_requested=body.refund_requested, subject=body.subject[:80])
    db.commit()
    db.refresh(t)
    return ticket_out(t, db)


# ---- Testimonials from astrologers' clients outside the app ----
@router.get("/astrologers/{aid}/testimonials")
def admin_testimonials(aid: int, _: User = Depends(admin_only), db: Session = Depends(get_db)):
    from .catalog import testimonial_out
    rows = db.query(Testimonial).filter_by(astrologer_id=aid).order_by(Testimonial.created_at.desc(), Testimonial.id.desc())
    return [testimonial_out(t) for t in rows]


@router.post("/astrologers/{aid}/testimonials")
def add_testimonial(aid: int, body: TestimonialIn, admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    from .catalog import testimonial_out
    if not body.consent:
        raise HTTPException(400, "Confirm the client agreed to this testimonial being shared")
    if not db.get(Astrologer, aid):
        raise HTTPException(404, "Astrologer not found")
    text, _ = redact_contacts(body.text.strip())  # no phone numbers or handles on public pages
    t = Testimonial(astrologer_id=aid, author=body.author.strip(), place=body.place.strip(), text=text,
                    source=body.source.strip(), added_by=admin.id)
    db.add(t)
    db.flush()
    audit(db, admin, "astrologer.testimonial_added", astrologer_id=aid, testimonial_id=t.id, source=t.source)
    db.commit()
    return testimonial_out(t)


@router.delete("/testimonials/{tid}")
def delete_testimonial(tid: int, admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    t = db.get(Testimonial, tid)
    if not t:
        raise HTTPException(404, "Not found")
    audit(db, admin, "astrologer.testimonial_removed", astrologer_id=t.astrologer_id, testimonial_id=tid)
    db.delete(t)
    db.commit()
    return {"ok": True}
