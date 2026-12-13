"""The watchdog: a scheduled check every minute over the signals that mean someone or something is
misbehaving, with alarms that open, update and resolve themselves, plus the two proofs an auditor asks for:
a tamper-evident activity log and a configuration posture checklist.

Signals: failed admin sign-ins, login-code floods, rejected payment webhooks, refused recharges, app crashes,
server errors (5xx) and throttled requests (429). An alarm emails the owner (at most hourly per kind) and
pushes to admin phones; the admin portal's Security page lists alarms, metrics and the checklist.
"""
import hashlib
import json
import logging
import threading
import time
from collections import deque
from datetime import timedelta

from sqlalchemy import func
from sqlalchemy.orm import Session

from .config import settings
from .models import AuditLog, SecurityAlarm, User, utcnow
from .notify import email_configured, push, sms_configured
from .payments_safety import throttled_alert
from .schemas import iso
from .security import verify_password
from .services import audit

log = logging.getLogger("astropower24.security")

# ---- Live counters fed by the HTTP layer: server errors and throttled requests ----
_lock = threading.Lock()
_errors: deque[tuple[float, str, int]] = deque(maxlen=5000)   # (monotonic time, path, status)
_throttles: deque[tuple[float, str]] = deque(maxlen=5000)


def record_response(path: str, status: int) -> None:
    now = time.monotonic()
    with _lock:
        if status >= 500:
            _errors.append((now, path, status))
        elif status == 429:
            _throttles.append((now, path))


def _since(q, seconds: int) -> int:
    cutoff = time.monotonic() - seconds
    with _lock:
        return sum(1 for e in q if e[0] >= cutoff)


def errors_in(seconds: int) -> int:
    return _since(_errors, seconds)


def throttles_in(seconds: int) -> int:
    return _since(_throttles, seconds)


def recent_errors(n: int = 10) -> list[dict]:
    now = time.monotonic()
    with _lock:
        tail = list(_errors)[-n:]
    return [{"path": p, "status": s, "ago_seconds": int(now - t)} for t, p, s in reversed(tail)]


# ---- Alarm rules: kind, title, how to count, threshold, window in minutes ----
def _audit_count(db: Session, action: str, since) -> int:
    return db.query(func.count(AuditLog.id)).filter(AuditLog.action == action, AuditLog.created_at >= since).scalar() or 0


RULES: list[tuple[str, str, object, int, int]] = [
    ("failed_admin_logins", "Admin password guessing", lambda db, since: _audit_count(db, "admin.login_failed", since), 8, 10),
    ("otp_flood", "Login-code flood", lambda db, since: _audit_count(db, "auth.otp_sent", since), 60, 10),
    ("webhook_rejected", "Payment webhook probing", lambda db, since: _audit_count(db, "payment.webhook_rejected", since), 5, 10),
    ("recharge_blocked", "Recharge limit abuse", lambda db, since: _audit_count(db, "payment.limit_blocked", since), 10, 10),
    ("app_crashes", "App crashes", lambda db, since: _audit_count(db, "app.crash", since), 5, 60),
    ("server_errors", "Server errors", lambda db, since: errors_in(600), 10, 10),
    ("throttled", "Throttled requests", lambda db, since: throttles_in(600), 100, 10),
]
QUIET_MINUTES = 15  # an alarm resolves itself after this long below its threshold

_last_tick: dict | None = None
_last_chain: dict | None = None


def _notify(db: Session, alarm: SecurityAlarm) -> None:
    body = (f"{alarm.title}: {alarm.count} in the last {alarm.detail.get('window_minutes')} minutes (threshold {alarm.threshold}).\n\n"
            "Open Settings > Security centre in the admin portal for details. Alarms resolve themselves once things are quiet.")
    throttled_alert(f"alarm:{alarm.kind}", f"Security alarm: {alarm.title}", body)
    admins = [u.id for u in db.query(User.id).filter(User.role == "admin", User.is_blocked.is_(False)).all()]
    if admins:
        push(db, admins, f"Security alarm: {alarm.title}", f"{alarm.count} events in {alarm.detail.get('window_minutes')} minutes", "/admin-security", urgent=True)


def run_security_tick(db: Session) -> dict:
    """Open, update and resolve alarms. Runs every minute; also on demand from the admin portal."""
    global _last_tick
    now = utcnow()
    opened, updated, resolved = [], [], []
    for kind, title, counter, threshold, minutes in RULES:
        since = now - timedelta(minutes=minutes)
        n = int(counter(db, since))
        alarm = db.query(SecurityAlarm).filter(SecurityAlarm.kind == kind, SecurityAlarm.resolved_at.is_(None)).first()
        if n >= threshold:
            if alarm:
                alarm.count, alarm.last_seen_at = max(alarm.count, n), now
                updated.append(kind)
            else:
                alarm = SecurityAlarm(kind=kind, title=title, count=n, threshold=threshold, opened_at=now, last_seen_at=now,
                                      detail={"window_minutes": minutes, "samples": recent_errors(5) if kind == "server_errors" else []})
                db.add(alarm)
                db.flush()
                audit(db, None, "security.alarm", kind=kind, title=title, count=n, threshold=threshold, window_minutes=minutes)
                log.warning("security alarm opened: %s (%d >= %d)", kind, n, threshold)
                _notify(db, alarm)
                opened.append(kind)
        elif alarm and now - alarm.last_seen_at >= timedelta(minutes=QUIET_MINUTES):
            alarm.resolved_at, alarm.note = now, f"quiet for {QUIET_MINUTES} minutes"
            audit(db, None, "security.alarm_resolved", kind=kind, title=title)
            resolved.append(kind)
    db.commit()
    _last_tick = {"checked_at": iso(now), "opened": opened, "updated": updated, "resolved": resolved}
    return _last_tick


def last_tick() -> dict | None:
    return _last_tick


def alarm_out(a: SecurityAlarm) -> dict:
    return {"id": a.id, "kind": a.kind, "title": a.title, "count": a.count, "threshold": a.threshold, "detail": a.detail or {},
            "opened_at": iso(a.opened_at), "last_seen_at": iso(a.last_seen_at), "resolved_at": iso(a.resolved_at), "note": a.note}


# ---- Tamper-evident activity log: every entry carries the hash of the one before it ----
def _digest(prev_hash: str, r: AuditLog) -> str:
    material = f"{prev_hash}|{r.id}|{r.actor_id}|{r.action}|{json.dumps(r.detail or {}, sort_keys=True, default=str)}|{r.created_at.isoformat()}"
    return hashlib.sha256(material.encode()).hexdigest()


def seal_audit_log(db: Session, limit: int = 5000) -> int:
    """Chain the entries written since the last seal. Changing or deleting a sealed entry later breaks the chain."""
    last = db.query(AuditLog).filter(AuditLog.hash.isnot(None)).order_by(AuditLog.id.desc()).first()
    prev, start = (last.hash, last.id) if last else ("genesis", 0)
    rows = db.query(AuditLog).filter(AuditLog.id > start).order_by(AuditLog.id).limit(limit).all()
    for r in rows:
        r.prev_hash, r.hash = prev, _digest(prev, r)
        prev = r.hash
    db.commit()
    return len(rows)


def verify_audit_chain(db: Session, limit: int = 50000) -> dict:
    global _last_chain
    rows = db.query(AuditLog).filter(AuditLog.hash.isnot(None)).order_by(AuditLog.id).limit(limit).all()
    prev, result = "genesis", None
    for i, r in enumerate(rows):
        if r.prev_hash != prev or r.hash != _digest(prev, r):
            result = {"ok": False, "broken_at": r.id, "checked": i, "sealed": len(rows)}
            break
        prev = r.hash
    if result is None:
        unsealed = db.query(func.count(AuditLog.id)).filter(AuditLog.hash.is_(None)).scalar() or 0
        result = {"ok": True, "checked": len(rows), "sealed": len(rows), "unsealed": unsealed, "last_id": rows[-1].id if rows else None}
    result["checked_at"] = iso(utcnow())
    _last_chain = result
    if not result["ok"]:
        log.error("audit log chain broken at entry %s", result["broken_at"])
        throttled_alert("audit_chain", "Activity log integrity check failed",
                        f"The activity log's hash chain is broken at entry #{result['broken_at']}: an entry was changed or removed "
                        "outside the application. Treat the database as compromised until this is explained.", every_seconds=6 * 3600)
    return result


def last_chain() -> dict | None:
    return _last_chain


# ---- Posture: the settings an auditor would check, as a pass/fail list ----
def posture(db: Session) -> dict:
    admins = db.query(User).filter(User.role == "admin").all()
    razorpay = bool(settings.razorpay_key_id)
    chain = _last_chain or {}
    items = [
        {"key": "production_mode", "label": "Production mode", "ok": settings.is_production,
         "detail": "APP_ENV=production turns off demo helpers, on-screen codes and API docs", "fix": "Set APP_ENV=production on the live server"},
        {"key": "admin_two_factor", "label": "Two-step sign-in on every admin account", "ok": bool(admins) and all(a.totp_secret for a in admins),
         "detail": f"{sum(1 for a in admins if a.totp_secret)} of {len(admins)} admin accounts", "fix": "Settings > Two-step sign-in"},
        {"key": "default_password_changed", "label": "Default admin password changed", "ok": not any(verify_password("admin12345", a.password_hash) for a in admins),
         "detail": "The seed password must never survive to launch", "fix": "Settings > Change password"},
        {"key": "admin_ip_allowlist", "label": "Admin portal limited to known networks", "ok": bool(settings.admin_allowed_ips.strip()),
         "detail": "ADMIN_ALLOWED_IPS", "fix": "List the office and home addresses in ADMIN_ALLOWED_IPS"},
        {"key": "encryption_key", "label": "Encryption key set (ID documents, bank and ID numbers, 2FA secrets)", "ok": bool(settings.data_encryption_key.strip()),
         "detail": "DATA_ENCRYPTION_KEY", "fix": "Generate a key and set DATA_ENCRYPTION_KEY"},
        {"key": "jwt_secret", "label": "Session signing secret is strong", "ok": len(settings.jwt_secret) >= 32 and "dev-only" not in settings.jwt_secret,
         "detail": "JWT_SECRET", "fix": "Set a random 48-character JWT_SECRET"},
        {"key": "otp_debug_off", "label": "Login codes never shown on screen", "ok": not settings.otp_debug,
         "detail": "OTP_DEBUG", "fix": "Set OTP_DEBUG=false"},
        {"key": "demo_off", "label": "Demo accounts switched off", "ok": not settings.demo_enabled,
         "detail": "DEMO_ENABLED", "fix": "Set DEMO_ENABLED=false on the live server"},
        {"key": "cors", "label": "Web app origin pinned", "ok": settings.cors_origins.strip() not in ("", "*"),
         "detail": "CORS_ORIGINS", "fix": "Set CORS_ORIGINS to the https address of the web app"},
        {"key": "webhook_secret", "label": "Payment webhook verified", "ok": (not razorpay) or bool(settings.razorpay_webhook_secret),
         "detail": "RAZORPAY_WEBHOOK_SECRET" if razorpay else "Payments are in test mode", "fix": "Paste the webhook secret from the Razorpay dashboard"},
        {"key": "email_alerts", "label": "Owner alerts can be emailed", "ok": email_configured(),
         "detail": "BREVO_API_KEY or SMTP_HOST", "fix": "Configure an email sender so alarms and sign-in alerts reach you"},
        {"key": "sms", "label": "Login codes by SMS", "ok": sms_configured(),
         "detail": "SMS_PROVIDER", "fix": "Connect MSG91 or Twilio with a DLT-approved sender"},
        {"key": "audit_chain", "label": "Activity log tamper-evident and intact", "ok": bool(chain.get("ok")),
         "detail": f"{chain.get('sealed', 0)} entries sealed" if chain else "Not checked yet", "fix": "Run the checks; a broken chain means the database was edited directly"},
    ]
    passed = sum(1 for i in items if i["ok"])
    return {"score": round(100 * passed / len(items)), "passed": passed, "total": len(items), "items": items}
