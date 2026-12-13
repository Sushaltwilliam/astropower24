"""Admin activity log: every sign-in, account, session, payment, expert and admin event, searchable.

Everything the platform records lands in `audit_logs`. This router turns those rows into a feed the
admin can filter by what happened (group), who did it (user, expert, consultation), when (days) and
free text, with per-day counts for a chart and a CSV export. Aggregation happens in Python so the same
code runs on SQLite (demo) and PostgreSQL (production).
"""
import csv
import io
from collections import Counter
from datetime import timedelta

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from sqlalchemy import String, cast, or_
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Astrologer, AuditLog, User, utcnow
from ..schemas import iso
from ..security import require_role
from ..services import audit

router = APIRouter(prefix="/admin", tags=["admin"])
admin_only = require_role("admin")
IST = timedelta(hours=5, minutes=30)

# What each action is about. A prefix ending in "." matches a family of actions.
GROUPS: dict[str, tuple[str, ...]] = {
    "signins": ("auth.login", "auth.logout", "auth.otp_sent", "admin.login", "admin.login_failed"),
    "accounts": ("account.created", "account.deleted", "profile.updated", "user.block"),
    "sessions": ("consultation.",),
    "wallet": ("wallet.", "payout.", "payment.", "payments.", "bank.", "referral."),
    "experts": ("astrologer.", "kyc."),
    "support": ("ticket.",),
    "admin": ("settings.", "horoscope.", "admin.password_changed", "admin.2fa_enabled", "admin.2fa_disabled",
              "admin.2fa_reset_by_operator", "admin.password_reset_by_operator", "analytics.export", "payments.export",
              "activity.export", "admin.reauth", "admin.reauth_failed", "security."),
    "system": ("app.crash",),
}
PERIODS = (1, 7, 30, 90, 0)  # 0 = everything


def group_of(action: str) -> str:
    for name, patterns in GROUPS.items():
        for p in patterns:
            if action == p or (p.endswith(".") and action.startswith(p)):
                return name
    return "other"


def _group_filter(name: str):
    patterns = GROUPS.get(name)
    if not patterns:
        return None
    return or_(*[AuditLog.action.like(p + "%") if p.endswith(".") else AuditLog.action == p for p in patterns])


def _detail_has(key: str, value: int):
    """Match `"key": value` inside the stored JSON (both SQLite and PostgreSQL keep the text as written)."""
    text = cast(AuditLog.detail, String)
    return or_(text.like(f'%"{key}": {value},%'), text.like(f'%"{key}": {value}}}%'))


def _query(db: Session, q: str, group: str, action: str, days: int, user_id: int, astrologer_id: int,
           consultation_id: int, with_group: bool = True):
    rows = db.query(AuditLog)
    if days:
        rows = rows.filter(AuditLog.created_at >= utcnow() - timedelta(days=days))
    if with_group and group:
        f = _group_filter(group)
        if f is not None:
            rows = rows.filter(f)
    if action:
        rows = rows.filter(AuditLog.action == action)
    if user_id:
        clauses = [AuditLog.actor_id == user_id, _detail_has("user_id", user_id), _detail_has("customer_id", user_id)]
        a = db.query(Astrologer).filter(Astrologer.user_id == user_id).first()
        if a:
            clauses.append(_detail_has("astrologer_id", a.id))
        rows = rows.filter(or_(*clauses))
    if astrologer_id:
        a = db.get(Astrologer, astrologer_id)
        clauses = [_detail_has("astrologer_id", astrologer_id)]
        if a:
            clauses += [AuditLog.actor_id == a.user_id, _detail_has("user_id", a.user_id)]
        rows = rows.filter(or_(*clauses))
    if consultation_id:
        rows = rows.filter(_detail_has("consultation_id", consultation_id))
    q = (q or "").strip()
    if q:
        like = f"%{q}%"
        clauses = [AuditLog.action.like(like), cast(AuditLog.detail, String).like(like)]
        people = db.query(User.id).filter(or_(User.name.ilike(like), User.phone.ilike(like), User.email.ilike(like))).limit(20).all()
        for (uid,) in people:
            clauses += [AuditLog.actor_id == uid, _detail_has("user_id", uid), _detail_has("customer_id", uid)]
        experts = db.query(Astrologer.id).filter(Astrologer.display_name.ilike(like)).limit(20).all()
        for (aid,) in experts:
            clauses.append(_detail_has("astrologer_id", aid))
        rows = rows.filter(or_(*clauses))
    return rows


def _people(db: Session, rows: list[AuditLog]) -> tuple[dict, dict]:
    uids, aids = set(), set()
    for r in rows:
        d = r.detail or {}
        if r.actor_id:
            uids.add(r.actor_id)
        for k in ("user_id", "customer_id", "astrologer_user_id"):
            if isinstance(d.get(k), int):
                uids.add(d[k])
        if isinstance(d.get("astrologer_id"), int):
            aids.add(d["astrologer_id"])
    users = {u.id: u for u in db.query(User).filter(User.id.in_(uids)).all()} if uids else {}
    astros = {a.id: a for a in db.query(Astrologer).filter(Astrologer.id.in_(aids)).all()} if aids else {}
    return users, astros


def _person(u: User | None) -> dict | None:
    if not u:
        return None
    return {"id": u.id, "name": u.name or u.email or u.phone or f"User #{u.id}", "role": u.role,
            "astrologer_id": u.astrologer.id if u.astrologer else None}


def _row(r: AuditLog, users: dict, astros: dict) -> dict:
    d = r.detail or {}
    a = astros.get(d.get("astrologer_id"))
    actor = users.get(r.actor_id)
    return {
        "id": r.id, "action": r.action, "group": group_of(r.action), "detail": d, "created_at": iso(r.created_at),
        "actor": _person(actor) or {"id": None, "name": "System", "role": "system", "astrologer_id": None},
        "user": _person(users.get(d.get("user_id"))),
        "customer": _person(users.get(d.get("customer_id"))),
        "astrologer": {"id": a.id, "name": a.display_name, "user_id": a.user_id} if a else None,
    }


@router.get("/activity")
def activity(q: str = "", group: str = "", action: str = "", days: int = 7, user_id: int = 0, astrologer_id: int = 0,
             consultation_id: int = 0, before: int = 0, limit: int = Query(100, ge=1, le=200),
             admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    days = days if days in PERIODS else 7
    base = _query(db, q, group, action, days, user_id, astrologer_id, consultation_id, with_group=False)
    # One light pass over (action, time) gives the chips their counts and the chart its bars.
    counts: Counter = Counter()
    per_day: Counter = Counter()
    gf = group
    for act, at in base.with_entities(AuditLog.action, AuditLog.created_at).all():
        g = group_of(act)
        counts[g] += 1
        if not gf or g == gf:
            per_day[(at + IST).date().isoformat()] += 1
    total = counts[gf] if gf else sum(counts.values())
    span = days or 30
    today = (utcnow() + IST).date()
    if not days and per_day:
        first = min(per_day)
        span = max(1, (today - type(today).fromisoformat(first)).days + 1)
    series = [{"date": (today - timedelta(days=i)).isoformat(), "value": per_day.get((today - timedelta(days=i)).isoformat(), 0)}
              for i in range(min(span, 90) - 1, -1, -1)]

    rows_q = _query(db, q, group, action, days, user_id, astrologer_id, consultation_id)
    if before:
        # Newest first by time (back-dated rows are not in id order); the cursor is the last row shown.
        edge = db.get(AuditLog, before)
        if edge:
            rows_q = rows_q.filter(or_(AuditLog.created_at < edge.created_at,
                                       (AuditLog.created_at == edge.created_at) & (AuditLog.id < edge.id)))
    rows = rows_q.order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).limit(limit + 1).all()
    more = len(rows) > limit
    rows = rows[:limit]
    users, astros = _people(db, rows)
    return {
        "days": days, "group": group, "total": total, "counts": dict(counts), "series": series,
        "rows": [_row(r, users, astros) for r in rows],
        "next": rows[-1].id if more and rows else None,
    }


def _sentence(row: dict) -> str:
    """The same plain-words line the app shows, for the spreadsheet."""
    d = row["detail"]
    who = row["actor"]["name"]
    cust = (row["customer"] or {}).get("name") or (f"customer #{d['customer_id']}" if d.get("customer_id") else "")
    exp = (row["astrologer"] or {}).get("name") or (f"expert #{d['astrologer_id']}" if d.get("astrologer_id") else "")
    user = (row["user"] or {}).get("name") or who
    rs = lambda p: f"₹{(p or 0) / 100:,.0f}"
    a = row["action"]
    if a == "account.created":
        return f"{user} created a {d.get('role', 'customer')} account via {d.get('method', 'otp')}"
    if a == "auth.login":
        return f"{user} signed in ({d.get('method', 'otp')})"
    if a == "auth.logout":
        return f"{user} signed out" + (" everywhere" if d.get("everywhere") else "")
    if a == "auth.otp_sent":
        return f"Login code sent by {d.get('channel', 'sms')} to {d.get('contact', '')} ({d.get('purpose', 'login')})"
    if a == "consultation.requested":
        return f"{cust} requested a {d.get('kind', 'chat')} with {exp} at {rs(d.get('rate_paise'))}/min"
    if a == "consultation.accepted":
        return f"{exp} accepted {cust}'s {d.get('kind', 'chat')} after {d.get('waited_seconds', 0)}s"
    if a == "consultation.started":
        return f"Call connected: {cust} with {exp}"
    if a == "consultation.ended":
        return f"{d.get('kind', 'chat').title()} ended ({d.get('reason', '')}): {d.get('minutes', 0)} min billed, {rs(d.get('amount_paise'))}"
    if a == "consultation.missed":
        return f"{exp} did not answer {cust}'s {d.get('kind', 'chat')} request"
    if a == "consultation.rejected":
        return f"{exp} declined {cust}'s {d.get('kind', 'chat')} request"
    if a == "consultation.cancelled":
        return f"{d.get('kind', 'chat').title()} cancelled ({d.get('reason', '')}) — {cust} with {exp}"
    if a == "consultation.review":
        return f"{cust} rated {exp} {d.get('rating', 0)}/5"
    if a == "consultation.refund":
        return f"{who} refunded {rs(d.get('amount_paise'))} for session #{d.get('consultation_id')}"
    if a == "wallet.recharge_started":
        return f"{user} started a recharge of {rs(d.get('amount_paise'))}"
    if a == "wallet.recharged":
        return f"{user} recharged {rs(d.get('amount_paise'))}"
    if a == "admin.reauth":
        return f"{who} confirmed their password for a sensitive action"
    if a == "admin.reauth_failed":
        return f"{who} failed to confirm their password for a sensitive action"
    if a == "security.alarm":
        return f"Security alarm opened: {d.get('title', d.get('kind', ''))} ({d.get('count', 0)} in {d.get('window_minutes', 0)} min)"
    if a == "security.alarm_resolved":
        return f"Security alarm resolved: {d.get('title', d.get('kind', ''))}" + (f" by {who}" if row["actor"]["role"] != "system" else "")
    if a == "security.check":
        return f"{who} ran the security checks: {d.get('sealed', 0)} log entries sealed, chain {'intact' if d.get('chain_ok') else 'BROKEN'}"
    if a == "kyc.number_viewed":
        return f"{who} viewed the ID number of {exp}"
    if a == "wallet.bonus":
        return f"{user} got a {d.get('percent', 0):g}% recharge bonus of {rs(d.get('amount_paise'))}"
    if a == "wallet.referral":
        return f"{user} got an invite reward of {rs(d.get('amount_paise'))}"
    if a == "referral.applied":
        return f"{user} entered a friend's invite code"
    if a == "wallet.adjust":
        return f"{who} adjusted {user}'s wallet by {rs(d.get('amount_paise'))}: {d.get('reason', '')}"
    if a == "astrologer.online":
        return f"{exp or user} went {'online' if d.get('online') else 'offline'}"
    if a == "payout.requested":
        return f"{exp or user} requested a payout of {rs(d.get('amount_paise'))}"
    if a == "ticket.created":
        return f"{user} opened a support ticket: {d.get('subject', '')}"
    if a == "payment.failed":
        return f"Payment of {rs(d.get('amount_paise'))} failed for {user}: {d.get('reason', '')}"
    if a == "payment.reconciled":
        return f"{user}'s recharge of {rs(d.get('amount_paise'))} was credited by the automatic check"
    if a == "payment.limit_blocked":
        return f"{user}'s recharge of {rs(d.get('amount_paise'))} was refused ({d.get('rule', '')} limit)"
    if a == "payment.webhook_rejected":
        return f"Payment webhook rejected from {d.get('ip', '')}: {d.get('reason', '')}"
    if a == "payment.mismatch":
        return f"Payment {d.get('payment_id', '')} did not match order {d.get('order_id', '')}: {d.get('reason', '')}"
    if a == "payments.check":
        return f"{who} ran the payment safety check: {d.get('credited', 0)} credited, {d.get('problems', 0)} problem(s)"
    if a == "bank.changed":
        return f"{exp or user} changed payout bank details to an account ending {d.get('ending', '')}"
    if a == "bank.added":
        return f"{exp or user} added payout bank details (account ending {d.get('ending', '')})"
    if a == "bank.viewed":
        return f"{who} viewed the bank account of {exp}"
    if a == "payout.blocked":
        return f"{exp or user}'s payout of {rs(d.get('amount_paise'))} was refused: {d.get('reason', '')}"
    return a.replace(".", " ").replace("_", " ")


@router.get("/activity.csv")
def activity_csv(q: str = "", group: str = "", action: str = "", days: int = 7, user_id: int = 0, astrologer_id: int = 0,
                 consultation_id: int = 0, admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    days = days if days in PERIODS else 7
    rows = (_query(db, q, group, action, days, user_id, astrologer_id, consultation_id)
            .order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).limit(5000).all())
    users, astros = _people(db, rows)
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["time (IST)", "group", "action", "actor", "actor role", "what happened", "customer", "expert", "consultation", "amount (Rs)"])
    for r in rows:
        row = _row(r, users, astros)
        d = row["detail"]
        w.writerow([(r.created_at + IST).strftime("%Y-%m-%d %H:%M:%S"), row["group"], r.action, row["actor"]["name"], row["actor"]["role"],
                    _sentence(row), (row["customer"] or row["user"] or {}).get("name", ""), (row["astrologer"] or {}).get("name", ""),
                    d.get("consultation_id", ""), f"{d['amount_paise'] / 100:.2f}" if d.get("amount_paise") else ""])
    audit(db, admin, "activity.export", days=days, group=group or "all", rows=len(rows))
    db.commit()
    now = utcnow() + IST
    return Response(out.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="astropower24-activity-{now:%Y%m%d}.csv"', "Cache-Control": "no-store"})
