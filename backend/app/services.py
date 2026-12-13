"""Business rules shared by the routers: settings, wallet ledger, billing, privacy and safety."""
import math
import os
import re
from datetime import datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .crypto import decrypt_bytes, encrypt_bytes
from .models import (Astrologer, AuditLog, AvailabilityAlert, Consultation, FamilyProfile, Favorite, Message, OtpCode, Payout,
                     BrowserPush, PushToken, SentMessage, Setting, User, WalletTxn, utcnow)
from .notify import push

DEFAULT_SETTINGS = {
    "commission_percent": 40.0,          # platform share of every consultation
    "min_balance_minutes": 5,            # wallet must cover this many minutes to start
    "request_timeout_seconds": 60,       # astrologer must accept within this
    "signup_bonus_paise": 0,
    "recharge_packs_paise": [10000, 25000, 50000, 100000, 200000],
    "gst_percent": 18.0,                 # shown on recharge; wallet gets the base amount
    "min_payout_paise": 10000,           # smallest withdrawal an astrologer can request
    "recharge_min_paise": 1000,          # ₹10: smallest single recharge
    "recharge_max_paise": 5000000,       # ₹50,000: largest single recharge
    "recharge_daily_cap_paise": 10000000,  # ₹1,00,000: most one customer can add in 24 hours
    "recharge_attempts_per_hour": 10,    # payment attempts (orders) one customer may start per hour
    "recharge_bonus_percent": 0.0,       # extra wallet credit on recharges of at least recharge_bonus_min_paise (0 = off)
    "recharge_bonus_min_paise": 50000,   # ₹500: the smallest recharge that earns the bonus
    "referral_bonus_paise": 0,           # both friends get this when an invited customer makes a first recharge (0 = off)
    "astrologer_signup_open": True,      # pause new astrologer registrations when False
    "support_email": "",                 # shown to customers and astrologers in Help and Privacy
    "support_phone": "",
    "free_first_minutes": 5,             # welcome offer: a new customer's first chat is free for this many minutes
    "waitlist_max": 10,                  # most customers who can queue for one busy astrologer
    "waitlist_hold_seconds": 180,        # how long the customer at the front has to start once it's their turn
    "no_reply_minutes": 2,               # a chat where the astrologer hasn't replied in this time ends free of charge
    "horoscope_push_hour": 7,            # India time for the optional morning horoscope notification
    "sms_cost_paise": 25,                # what the SMS provider charges per OTP text; drives the admin spend tiles
    "business_name": "",                 # shown on GST invoices
    "business_state": "Rajasthan",       # where the company is GST-registered: recharges from here get CGST + SGST
    "gst_international_percent": 18.0,   # GST on recharges by customers outside India (set 0 if treated as export)
    "business_gstin": "",
    "business_address": "",
}

# Allowed range for each numeric setting; anything outside is refused.
SETTING_LIMITS = {
    "commission_percent": (0, 90), "min_balance_minutes": (1, 60), "request_timeout_seconds": (15, 3600),
    "signup_bonus_paise": (0, 100000), "gst_percent": (0, 50), "gst_international_percent": (0, 50), "min_payout_paise": (100, 10000000),
    "free_first_minutes": (0, 30), "no_reply_minutes": (1, 10), "waitlist_max": (0, 50), "waitlist_hold_seconds": (60, 900), "horoscope_push_hour": (5, 11),
    "sms_cost_paise": (0, 10000), "recharge_min_paise": (100, 1000000), "recharge_max_paise": (1000, 100000000),
    "recharge_daily_cap_paise": (1000, 1000000000), "recharge_attempts_per_hour": (1, 100),
    "recharge_bonus_percent": (0, 100), "recharge_bonus_min_paise": (100, 100000000), "referral_bonus_paise": (0, 100000),
}


def clean_setting(key: str, value):
    """Coerce a submitted value to the setting's type and range, or raise a readable 400."""
    default = DEFAULT_SETTINGS[key]
    try:
        if isinstance(default, bool):
            value = value if isinstance(value, bool) else str(value).lower() in ("1", "true", "yes", "on")
        elif isinstance(default, list):
            value = sorted({int(v) for v in value if int(v) >= 100})
            if not value:
                raise ValueError
        elif isinstance(default, (int, float)):
            value = type(default)(value)
        else:
            value = str(value).strip()[:200]
    except (TypeError, ValueError):
        raise HTTPException(400, f"Invalid value for {key.replace('_', ' ')}")
    lo_hi = SETTING_LIMITS.get(key)
    if lo_hi and not lo_hi[0] <= value <= lo_hi[1]:
        raise HTTPException(400, f"{key.replace('_', ' ').capitalize()} must be between {lo_hi[0]} and {lo_hi[1]}")
    return value


def get_setting(db: Session, key: str):
    row = db.get(Setting, key)
    return row.value["v"] if row else DEFAULT_SETTINGS[key]


def all_settings(db: Session) -> dict:
    return {k: get_setting(db, k) for k in DEFAULT_SETTINGS}


def set_setting(db: Session, key: str, value) -> None:
    if key not in DEFAULT_SETTINGS:
        raise HTTPException(400, f"Unknown setting {key}")
    row = db.get(Setting, key)
    if row:
        row.value = {"v": value}
    else:
        db.add(Setting(key=key, value={"v": value}))


def audit(db: Session, actor: User | None, action: str, **detail) -> None:
    db.add(AuditLog(actor_id=actor.id if actor else None, action=action, detail=detail))


def post_wallet(db: Session, user: User, amount_paise: int, kind: str, description: str, ref: str | None = None) -> WalletTxn | None:
    """Append a ledger entry and update the cached balance.

    `ref` makes the entry idempotent: posting the same ref twice is a no-op
    (returns None), which is what makes payment webhooks safe to replay.
    """
    if ref and db.query(WalletTxn).filter_by(ref=ref).first():
        return None
    # Lock the wallet row before reading it: a no-op UPDATE takes SQLite's write lock (with_for_update alone does
    # nothing there), FOR UPDATE does it on PostgreSQL. Two debits or credits then run one after the other.
    db.execute(update(User).where(User.id == user.id).values(wallet_paise=User.wallet_paise).execution_options(synchronize_session=False))
    db.refresh(user, with_for_update=True)
    new_balance = user.wallet_paise + amount_paise
    if new_balance < 0:
        raise HTTPException(400, "Insufficient wallet balance")
    user.wallet_paise = new_balance
    txn = WalletTxn(user_id=user.id, amount_paise=amount_paise, balance_after=new_balance,
                    kind=kind, description=description, ref=ref)
    db.add(txn)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        return None
    return txn


def allowed_seconds(balance_paise: int, rate_paise: int) -> int:
    """How long a consultation may run on this balance (whole minutes only)."""
    if rate_paise <= 0:
        return 10**9
    return (balance_paise // rate_paise) * 60


def budget_paise(c: Consultation, customer: User) -> int:
    """What this session may cost: the wallet, or less if the customer set a spending limit."""
    return min(customer.wallet_paise, c.spend_limit_paise) if c.spend_limit_paise else customer.wallet_paise


def session_seconds(c: Consultation, customer: User) -> int:
    """How long this consultation may run: free welcome minutes plus what the budget pays for."""
    return allowed_seconds(budget_paise(c, customer), c.rate_paise) + c.free_minutes * 60


def free_minutes_for(db: Session, user: User) -> int:
    """Welcome minutes for a customer's first consultation that actually started (missed requests don't count)."""
    n = get_setting(db, "free_first_minutes")
    if not n:
        return 0
    used = db.query(Consultation).filter(Consultation.customer_id == user.id, Consultation.free_minutes > 0,
                                         Consultation.status.in_(["active", "ended"])).first()
    return 0 if used else n


def astrologer_replied(db: Session, c: Consultation) -> bool:
    return db.query(Message).filter(Message.consultation_id == c.id, Message.sender_id == c.astrologer.user_id).first() is not None


def notify_available(db: Session, a: Astrologer) -> None:
    """Tell everyone who tapped 'Notify me' that this astrologer can take a consultation now."""
    alerts = db.query(AvailabilityAlert).filter_by(astrologer_id=a.id).all()
    if not alerts:
        return
    push(db, [x.user_id for x in alerts], f"{a.display_name} is online", "Tap to start your consultation.", f"/astrologer/{a.id}", urgent=True)
    for x in alerts:
        db.delete(x)


def system_message(db: Session, consultation: Consultation, body: str) -> Message:
    msg = Message(consultation_id=consultation.id, sender_id=None, body=body)
    db.add(msg)
    db.flush()
    return msg


def finish_consultation(db: Session, c: Consultation, reason: str, actor: User | None = None,
                        seconds: int | None = None, ended_at: datetime | None = None) -> Consultation:
    """End an active consultation and settle it. Safe to call twice."""
    db.refresh(c, with_for_update=True)  # the billing loop and an End tap can't both settle the same session
    if c.status not in ("connecting", "active"):
        return c
    previous_status = c.status
    terminal_status = 'cancelled' if previous_status == 'connecting' else 'ended'
    claimed = db.execute(update(Consultation).where(Consultation.id == c.id, Consultation.status == previous_status)
                         .values(status=terminal_status).execution_options(synchronize_session=False)).rowcount
    if not claimed:
        db.refresh(c)
        return finish_consultation(db, c, reason, actor, seconds, ended_at) if c.status in ('connecting', 'active') else c
    c.status = terminal_status
    now = ended_at or utcnow()
    if c.kind == 'call' and (c.call_ref or '').startswith('ap24-'):
        from .voice import close_room
        try:
            close_room(c.call_ref)
            c.voice_room_closed = True
        except HTTPException:
            pass  # Stop billing even if the media server is unavailable; cleanup retries later.
    if previous_status == 'connecting':
        c.status, c.ended_at, c.end_reason = 'cancelled', now, reason
        system_message(db, c, 'Call did not connect. Nothing was charged.')
        audit(db, actor, "consultation.cancelled", consultation_id=c.id, kind=c.kind, customer_id=c.customer_id,
              astrologer_id=c.astrologer_id, reason=reason)
        return c
    c.status = "ended"
    c.ended_at = now
    c.end_reason = reason
    # Phone calls are billed on the talk time the telephony provider reports; everything else on the clock.
    seconds = max(0, int(seconds if seconds is not None else (now - c.started_at).total_seconds()))
    customer = db.get(User, c.customer_id)
    db.refresh(customer)
    astro = db.get(Astrologer, c.astrologer_id)
    # Bill every started minute after the free welcome minutes, never more than the budget
    # (wallet or the customer's own limit), and nothing at all if the astrologer never replied in chat.
    minutes = math.ceil(seconds / 60) if seconds else 0
    paid = max(0, minutes - c.free_minutes)
    if c.rate_paise:
        paid = min(paid, budget_paise(c, customer) // c.rate_paise)
    no_reply = c.kind == "chat" and not astrologer_replied(db, c)
    if no_reply:
        paid = 0
    amount = paid * c.rate_paise
    share = int(round(amount * (100 - c.commission_percent) / 100))
    c.billed_seconds, c.billed_minutes, c.amount_paise, c.astrologer_share_paise = seconds, paid, amount, share

    if amount:
        post_wallet(db, customer, -amount, "consultation",
                    f"{c.kind.title()} with {astro.display_name} ({paid} min)", ref=f"consult:{c.id}")
    add_earnings(db, astro, share, minutes)
    if no_reply:
        note = "You were not charged because the astrologer didn't reply."
    else:
        free = min(minutes, c.free_minutes)
        note = (f"{minutes} min" + (f", first {free} free" if free else "") + f". Charged ₹{amount / 100:.2f}.")
    system_message(db, c, f"Consultation ended ({reason}). {note}")
    audit(db, actor, "consultation.ended", consultation_id=c.id, kind=c.kind, customer_id=c.customer_id,
          astrologer_id=c.astrologer_id, reason=reason, seconds=seconds, minutes=paid, amount_paise=amount,
          free_minutes=min(minutes, c.free_minutes), no_reply=no_reply)
    if astro.is_online:
        notify_available(db, astro)
    return c


def add_earnings(db: Session, astro: Astrologer, paise: int, minutes: int) -> None:
    """Change an astrologer's totals in SQL, so a settlement and a refund at the same moment can't overwrite each other."""
    db.execute(update(Astrologer).where(Astrologer.id == astro.id)
               .values(earnings_paise=Astrologer.earnings_paise + paise, total_minutes=Astrologer.total_minutes + minutes)
               .execution_options(synchronize_session=False))
    db.expire(astro, ["earnings_paise", "total_minutes"])


def refund_consultation(db: Session, c: Consultation, actor: User, note: str) -> None:
    if c.status != "ended" or c.refunded or not c.amount_paise:
        raise HTTPException(400, "Nothing to refund for this consultation")
    customer = db.get(User, c.customer_id)
    if post_wallet(db, customer, c.amount_paise, "refund", f"Refund for consultation #{c.id}", ref=f"refund:{c.id}") is None:
        raise HTTPException(409, "This consultation was already refunded")
    astro = db.get(Astrologer, c.astrologer_id)
    add_earnings(db, astro, -c.astrologer_share_paise, 0)
    c.refunded = True
    audit(db, actor, "consultation.refund", consultation_id=c.id, amount_paise=c.amount_paise, note=note)


def expire_and_cutoff(db: Session) -> list[Consultation]:
    """Background tick: mark unanswered requests missed, end sessions the wallet can't cover.

    Returns consultations whose state changed so callers can notify sockets.
    """
    changed = []
    now = utcnow()
    timeout = get_setting(db, "request_timeout_seconds")
    for c in db.query(Consultation).filter(Consultation.status.in_(["requested", "connecting", "active"])).all():
        if (c.call_ref or "").startswith("cd-") and c.status != "requested":
            continue  # phone calls are settled from CallerDesk's call report (callerdesk.tick)
        if c.status == "requested" and (now - c.requested_at).total_seconds() > timeout:
            c.status, c.ended_at, c.end_reason = "missed", now, "astrologer did not respond"
            audit(db, None, "consultation.missed", consultation_id=c.id, kind=c.kind, customer_id=c.customer_id,
                  astrologer_id=c.astrologer_id, waited_seconds=int(timeout))
            changed.append(c)
        elif c.status == "connecting" and (now - (c.voice_connect_started_at or c.requested_at)).total_seconds() > 75:
            finish_consultation(db, c, 'call connection timed out')
            changed.append(c)
        elif c.status == "active":
            customer = db.get(User, c.customer_id)
            elapsed = (now - c.started_at).total_seconds()
            if c.kind == "chat" and elapsed >= get_setting(db, "no_reply_minutes") * 60 and not astrologer_replied(db, c):
                finish_consultation(db, c, "astrologer did not reply")
                changed.append(c)
            elif elapsed >= session_seconds(c, customer):
                finish_consultation(db, c, "spending limit reached" if c.spend_limit_paise and c.spend_limit_paise < customer.wallet_paise
                                    else "wallet balance exhausted")
                changed.append(c)
    db.commit()
    return changed


# ---- ID documents: encrypted at rest ----
DOC_TYPES = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".pdf": "application/pdf"}


def write_document(folder: str, stem: str, ext: str, data: bytes) -> str:
    """Encrypt and save a document; returns its path. Readable only by the API process user."""
    os.makedirs(folder, mode=0o700, exist_ok=True)
    path = os.path.join(folder, f"{stem}{ext}.enc")
    with open(path, "wb", opener=lambda p, f: os.open(p, f, 0o600)) as fh:
        fh.write(encrypt_bytes(data))
    return path


def read_document(path: str) -> tuple[bytes, str]:
    """Return (plain bytes, media type). Files saved before encryption existed are read as they are."""
    with open(path, "rb") as fh:
        raw = fh.read()
    if path.endswith(".enc"):
        path, raw = path[:-4], decrypt_bytes(raw)
    return raw, DOC_TYPES.get(os.path.splitext(path)[1].lower(), "application/octet-stream")


def remove_document(path: str | None) -> None:
    if path and os.path.exists(path):
        os.remove(path)


# ---- Chat safety: keep contact details and payment handles off the platform ----
_PHONE = re.compile(r"(?<![\d])(?:\+?\d{1,3}[\s-]?)?(?:\d[\s-]?){9}\d(?![\d])")
_EMAIL_OR_UPI = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)*")
_LINK = re.compile(r"(?:https?://|www\.)\S+|\b[\w-]+\.(?:com|in|net|org|me|io|co|app|link|ly|xyz|info)\b\S*", re.I)
HIDDEN = "[hidden]"
SAFETY_NOTICE = ("For your safety, phone numbers, emails, UPI IDs and links are hidden in chat. "
                 "Keep conversations and payments on AstroPower24.")


def redact_contacts(text: str) -> tuple[str, bool]:
    """Replace phone numbers, emails/UPI IDs and links with [hidden]. Returns (text, changed)."""
    out = _LINK.sub(HIDDEN, text)
    out = _EMAIL_OR_UPI.sub(HIDDEN, out)
    out = _PHONE.sub(HIDDEN, out)
    return out, out != text


# ---- Housekeeping ----
def record_message(db: Session, channel: str, provider: str, purpose: str = "otp") -> None:
    """Count a text or email that was really sent, priced at today's rate so later rate changes don't rewrite history."""
    cost = int(get_setting(db, "sms_cost_paise")) if channel == "sms" else 0
    db.add(SentMessage(channel=channel, provider=provider, purpose=purpose, cost_paise=cost))


def purge_expired(db: Session) -> int:
    """Delete login codes older than a day; they are useless after expiry and still personal data."""
    cutoff = utcnow() - timedelta(days=1)
    n = db.query(OtpCode).filter(OtpCode.created_at < cutoff).delete(synchronize_session=False)
    db.commit()
    return n


# ---- Account deletion (DPDP Act: the person can erase their data) ----
def delete_account(db: Session, user: User) -> None:
    """Erase personal data but keep money records, which the law requires us to retain.

    Consultations and wallet entries stay (anonymised through the user row); messages the
    person wrote are blanked; ID documents and bank details are destroyed.
    """
    open_c = db.query(Consultation).filter(Consultation.status.in_(["requested", "connecting", "active"]),
                                           (Consultation.customer_id == user.id) |
                                           (Consultation.astrologer_id == (user.astrologer.id if user.astrologer else -1))).first()
    if open_c:
        raise HTTPException(409, "Finish your current consultation first")
    a = user.astrologer
    if a:
        pending = sum(p.amount_paise for p in db.query(Payout).filter_by(astrologer_id=a.id, status="requested"))
        if a.earnings_paise - a.paid_out_paise - pending > 0 or pending:
            raise HTTPException(409, "You still have earnings to be paid. Request a payout and wait for it before deleting.")
        remove_document(a.kyc_document)
        a.display_name, a.bio, a.photo_url, a.skills, a.languages = "Former astrologer", "", "", [], []
        a.kyc_id_type = a.kyc_id_number = a.kyc_document = a.bank_account = a.bank_ifsc = ""
        a.status, a.is_online = "suspended", False
        from .callerdesk import sync_member
        sync_member(db, a)  # switch their CallerDesk agent off while the number is still known (needs the phone)
    db.query(Message).filter(Message.sender_id == user.id).update({"body": "[message deleted]"}, synchronize_session=False)
    user.name, user.phone, user.email = "Deleted user", None, None
    user.gender = user.birth_date = user.birth_time = user.birth_place = None
    user.password_hash = user.totp_secret = None
    db.query(PushToken).filter_by(user_id=user.id).delete(synchronize_session=False)
    db.query(BrowserPush).filter_by(user_id=user.id).delete(synchronize_session=False)
    db.query(Favorite).filter_by(user_id=user.id).delete(synchronize_session=False)
    db.query(AvailabilityAlert).filter_by(user_id=user.id).delete(synchronize_session=False)
    remove_family_profiles(db, [f.id for f in db.query(FamilyProfile).filter_by(user_id=user.id)])
    user.daily_horoscope = False
    user.is_blocked, user.deleted_at = True, utcnow()
    user.token_version += 1
    audit(db, user, "account.deleted", user_id=user.id, role=user.role)


def remove_family_profiles(db: Session, ids: list[int]) -> None:
    """Delete family profiles; past consultations simply lose the link (their billing records stay)."""
    if not ids:
        return
    db.query(Consultation).filter(Consultation.profile_id.in_(ids)).update({"profile_id": None}, synchronize_session=False)
    db.query(FamilyProfile).filter(FamilyProfile.id.in_(ids)).delete(synchronize_session=False)


_last_horoscope_day: str = ""


def send_daily_horoscopes(db: Session) -> int:
    """Once a day at the configured India-time hour, notify customers who turned on the morning horoscope."""
    global _last_horoscope_day
    from datetime import datetime

    from . import horoscope
    now = datetime.now(horoscope.IST)
    day = now.date().isoformat()
    if day == _last_horoscope_day or now.hour < get_setting(db, "horoscope_push_hour"):
        return 0
    _last_horoscope_day = day
    users = db.query(User).filter(User.daily_horoscope.is_(True), User.role == "customer", User.birth_date.isnot(None),
                                  User.deleted_at.is_(None)).all()
    by_sign: dict[str, list[int]] = {}
    for u in users:
        by_sign.setdefault(horoscope.sun_sign(u.birth_date), []).append(u.id)
    for sign, ids in by_sign.items():
        push(db, ids, f"Your {sign} horoscope for today", "A short read for a good start to the day.", "/")
    return len(users)
