import logging
import re
import secrets
from datetime import timedelta

import httpx
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from ..config import settings
from .. import msg91_widget
from ..db import get_db
from ..models import Astrologer, AuditLog, BrowserPush, OtpCode, PushToken, User, utcnow
from ..schemas import AdminLogin, DemoLogin, GoogleLogin, OtpRequest, OtpVerify, PhoneChangeRequest, PhoneChangeVerify, user_out
from ..crypto import decrypt_text, totp_match
from ..notify import alert_new_sign_in, email_configured, send_email, send_sms_otp, sms_configured
from ..security import check_admin_ip, client_ip, create_token, current_user, hash_otp, limiter, revoke_all_sessions, verify_password
from ..services import audit, get_setting, post_wallet, record_message
from .catalog import SKILLS

router = APIRouter(prefix="/auth", tags=["auth"])
log = logging.getLogger("astropower24.auth")

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
BIO_MIN = 30
OTP_WINDOW = settings.otp_window_minutes * 60
LOGIN_WINDOW = settings.login_window_minutes * 60


def astrologer_signup_problems(body: OtpVerify | GoogleLogin) -> list[str]:
    """Everything a new astrologer must give at registration; empty when complete."""
    missing = []
    if len(body.name.strip()) < 2:
        missing.append("full name")
    if body.experience_years is None:
        missing.append("years of experience")
    if not [s for s in body.skills if s in SKILLS]:
        missing.append("at least one speciality")
    if not [l for l in body.languages if l.strip()]:
        missing.append("at least one language")
    if len(body.bio.strip()) < BIO_MIN:
        missing.append(f"about you (at least {BIO_MIN} characters)")
    return missing


def mask_contact(contact: str) -> str:
    """'+919876543210' -> '+91 ****3210', 'ananya@gmail.com' -> 'a***@gmail.com': enough to recognise, not to reuse."""
    if "@" in contact:
        name, _, domain = contact.partition("@")
        return f"{name[:1]}***@{domain}"
    return f"{contact[:3]} ****{contact[-4:]}" if len(contact) > 7 else "****"


def is_review_contact(contact: str) -> bool:
    """The store-review test account(s): a fixed code, no SMS. Needs a 6-digit REVIEW_LOGIN_CODE to be on at all."""
    code = settings.review_login_code
    if not (code.isdigit() and len(code) == 6):
        return False
    allowed = set()
    for raw in settings.review_login_contacts.split(","):
        if raw.strip():
            try:
                allowed.add(normalize_contact(raw)[1])
            except HTTPException:
                continue
    return contact in allowed


def normalize_contact(raw: str) -> tuple[str, str]:
    """Return (kind, normalized) where kind is 'phone' or 'email'."""
    raw = raw.strip()
    if "@" in raw:
        if not EMAIL_RE.match(raw):
            raise HTTPException(400, "Enter a valid email address")
        return "email", raw.lower()
    digits = re.sub(r"\D", "", raw)
    if len(digits) == 10:
        digits = "91" + digits
    if not 11 <= len(digits) <= 15:
        raise HTTPException(400, "Enter a valid mobile number")
    return "phone", "+" + digits


def send_otp(kind: str, contact: str, code: str) -> tuple[str, str] | None:
    """Deliver the code; returns (channel, provider) when a real message went out, None when only shown on screen."""
    if kind == "email" and email_configured():
        try:
            send_email(contact, f"{code} is your AstroPower24 login code",
                       f"Your AstroPower24 login code is {code}. It is valid for {settings.otp_ttl_minutes} minutes.\n\n"
                       "Never share this code with anyone. AstroPower24 staff and astrologers will never ask for it.\n"
                       "If you didn't try to sign in, you can ignore this email.")
        except Exception as e:
            log.error("login email failed: %s", e)
            raise HTTPException(503, "We couldn't send the code right now. Please try again in a minute.")
        return "email", "brevo" if settings.brevo_api_key.strip() else "smtp"
    if kind == "phone" and sms_configured():
        send_sms_otp(contact, code)
        return "sms", settings.sms_provider
    if settings.show_otp:
        log.info("OTP for %s: %s", contact, code)
        return None
    raise HTTPException(503, "Text messages aren't set up yet. Please sign in with your email."
                        if kind == "phone" else "Email codes aren't set up yet. Please try again later.")


@router.post("/request-otp")
def request_otp(body: OtpRequest, request: Request, db: Session = Depends(get_db)):
    limiter.check(f"otp-ip:{client_ip(request)}", settings.otp_requests_per_ip, OTP_WINDOW)
    kind, contact = normalize_contact(body.contact)
    exists = db.query(User).filter(getattr(User, kind) == contact).first() is not None
    if body.purpose == "register" and exists:
        raise HTTPException(400, "This number is already registered. Please sign in instead.")
    if body.purpose == "login" and not exists:
        raise HTTPException(404, "No account found. Tap Register to create one.")
    window_start = utcnow() - timedelta(minutes=settings.otp_window_minutes)
    recent = db.query(OtpCode).filter(OtpCode.contact == contact, OtpCode.created_at >= window_start).count()
    if recent >= settings.otp_requests_per_window:
        raise HTTPException(429, "Too many codes requested. Please wait a few minutes.")
    review = is_review_contact(contact)
    use_widget = not review and kind == "phone" and settings.sms_provider == "msg91_widget"
    code = settings.review_login_code if review else "" if use_widget else f"{secrets.randbelow(10**6):06d}"
    provider_request_id = msg91_widget.send(contact) if use_widget else None
    db.query(OtpCode).filter(OtpCode.contact == contact, OtpCode.used.is_(False)).update({"used": True})
    db.add(OtpCode(contact=contact, code_hash="" if use_widget else hash_otp(contact, code),
                   provider="msg91_widget" if use_widget else None,
                   provider_request_id=provider_request_id,
                   provider_widget_id=settings.msg91_widget_id if use_widget else None,
                   expires_at=utcnow() + timedelta(minutes=settings.otp_ttl_minutes)))
    sent = None if review else ("sms", "msg91_widget") if use_widget else send_otp(kind, contact, code)
    if sent:
        record_message(db, *sent)
    audit(db, None, "auth.otp_sent", contact=mask_contact(contact), channel=sent[0] if sent else kind,
          purpose=body.purpose, existing=exists, ip=client_ip(request), store_review=review)
    db.commit()
    out = {"sent": True, "contact": contact}
    if not use_widget and settings.show_otp and demo_allowed(request):
        out["dev_code"] = code
    return out


@router.post("/verify-otp")
def verify_otp(body: OtpVerify, request: Request, db: Session = Depends(get_db)):
    limiter.check(f"verify-ip:{client_ip(request)}", settings.otp_requests_per_ip * 2, OTP_WINDOW)
    kind, contact = normalize_contact(body.contact)
    existing = db.query(User).filter(getattr(User, kind) == contact).first()
    signup_checks(db, existing, body)
    otp = (db.query(OtpCode).filter(OtpCode.contact == contact, OtpCode.used.is_(False))
           .order_by(OtpCode.id.desc()).first())
    if not otp or otp.expires_at < utcnow():
        raise HTTPException(400, "Code expired. Please request a new one.")
    limiter.check(f"verify-contact:{contact}", settings.otp_max_attempts * 3, OTP_WINDOW)
    # Count the attempt in one SQL statement and save it before checking the code: parallel guesses can't
    # all read the same count and slip past the limit.
    bumped = (db.query(OtpCode).filter(OtpCode.id == otp.id, OtpCode.used.is_(False), OtpCode.attempts < settings.otp_max_attempts)
              .update({"attempts": OtpCode.attempts + 1}, synchronize_session=False))
    db.commit()
    if not bumped:
        db.query(OtpCode).filter(OtpCode.id == otp.id).update({"used": True}, synchronize_session=False)
        db.commit()
        raise HTTPException(400, "Too many wrong attempts. Please request a new code.")
    db.refresh(otp)
    if otp.provider == "msg91_widget":
        # Persist attempts before calling a remote service, including rejected/time-out requests.
        db.commit()
        if kind != "phone":
            raise HTTPException(400, "Incorrect code")
        msg91_widget.verify(contact, otp.provider_request_id, otp.provider_widget_id, body.code.strip())
        # Only one successful request may consume this local challenge.
        claimed = db.query(OtpCode).filter(OtpCode.id == otp.id, OtpCode.used.is_(False)).update(
            {"used": True}, synchronize_session=False)
        if not claimed:
            raise HTTPException(400, "Code already used. Please request a new one.")
    elif otp.provider:
        raise HTTPException(400, "Code could not be verified. Please request a new one.")
    elif hash_otp(contact, body.code.strip()) != otp.code_hash:
        db.commit()
        raise HTTPException(400, "Incorrect code")
    otp.used = True
    return finish_sign_in(db, request, existing, kind, contact, body, "otp")


# ---- Changing the mobile number on a signed-in account (verified by a code sent to the new number) ----
def _new_phone(db: Session, user: User, raw: str) -> str:
    kind, phone = normalize_contact(raw)
    if kind != "phone":
        raise HTTPException(400, "Enter a mobile number")
    if phone == user.phone:
        raise HTTPException(400, "That is already your number")
    if db.query(User).filter(User.phone == phone, User.id != user.id).first():
        raise HTTPException(400, "That number is already used by another account")
    return phone


def _change_key(user: User, phone: str) -> str:
    # Codes for a number change live under their own key, so they can never be used to sign in.
    return f"phone-change:{user.id}:{phone}"


@router.post("/phone/request")
def phone_change_request(body: PhoneChangeRequest, request: Request, user: User = Depends(current_user),
                         db: Session = Depends(get_db)):
    if user.role == "admin":
        raise HTTPException(403, "Admins sign in with email and password")
    limiter.check(f"phone-change:{user.id}", 5, OTP_WINDOW)
    limiter.check(f"otp-ip:{client_ip(request)}", settings.otp_requests_per_ip, OTP_WINDOW)
    phone = _new_phone(db, user, body.phone)
    key = _change_key(user, phone)
    use_widget = settings.sms_provider == "msg91_widget"
    code = "" if use_widget else f"{secrets.randbelow(10**6):06d}"
    provider_request_id = msg91_widget.send(phone) if use_widget else None
    db.query(OtpCode).filter(OtpCode.contact == key, OtpCode.used.is_(False)).update({"used": True})
    db.add(OtpCode(contact=key, code_hash="" if use_widget else hash_otp(key, code),
                   provider="msg91_widget" if use_widget else None, provider_request_id=provider_request_id,
                   provider_widget_id=settings.msg91_widget_id if use_widget else None,
                   expires_at=utcnow() + timedelta(minutes=settings.otp_ttl_minutes)))
    sent = ("sms", "msg91_widget") if use_widget else send_otp("phone", phone, code)
    if sent:
        record_message(db, *sent)
    audit(db, user, "account.phone_change_code_sent", user_id=user.id, to=mask_contact(phone), ip=client_ip(request))
    db.commit()
    out = {"sent": True, "phone": phone}
    if not use_widget and settings.show_otp and demo_allowed(request):
        out["dev_code"] = code
    return out


@router.post("/phone/verify")
def phone_change_verify(body: PhoneChangeVerify, request: Request, background: BackgroundTasks,
                        user: User = Depends(current_user), db: Session = Depends(get_db)):
    phone = _new_phone(db, user, body.phone)
    key = _change_key(user, phone)
    otp = db.query(OtpCode).filter(OtpCode.contact == key, OtpCode.used.is_(False)).order_by(OtpCode.id.desc()).first()
    if not otp or otp.expires_at < utcnow():
        raise HTTPException(400, "Code expired. Please request a new one.")
    # Count the attempt in SQL before checking, so parallel guesses can't slip past the limit.
    bumped = (db.query(OtpCode).filter(OtpCode.id == otp.id, OtpCode.used.is_(False), OtpCode.attempts < settings.otp_max_attempts)
              .update({"attempts": OtpCode.attempts + 1}, synchronize_session=False))
    db.commit()
    if not bumped:
        db.query(OtpCode).filter(OtpCode.id == otp.id).update({"used": True}, synchronize_session=False)
        db.commit()
        raise HTTPException(400, "Too many wrong attempts. Please request a new code.")
    db.refresh(otp)
    if otp.provider == "msg91_widget":
        msg91_widget.verify(phone, otp.provider_request_id, otp.provider_widget_id, body.code.strip())
    elif otp.provider or hash_otp(key, body.code.strip()) != otp.code_hash:
        raise HTTPException(400, "Incorrect code")
    if not db.query(OtpCode).filter(OtpCode.id == otp.id, OtpCode.used.is_(False)).update({"used": True}, synchronize_session=False):
        raise HTTPException(400, "Code already used. Please request a new one.")
    old = user.phone
    user.phone = phone
    audit(db, user, "account.phone_changed", user_id=user.id, old=mask_contact(old) if old else None,
          new=mask_contact(phone), ip=client_ip(request))
    db.commit()
    if user.astrologer:
        # Calls ring the astrologer's phone: move their CallerDesk agent to the new number.
        from .. import callerdesk
        background.add_task(callerdesk.sync_member_later, user.astrologer.id)
    # Sign-in tokens are tied to the number, so every other device is now signed out; this one gets a fresh token.
    return {"user": user_out(user), "token": create_token(user)}


def signup_checks(db: Session, existing: User | None, body: OtpVerify | GoogleLogin) -> None:
    """What a new account must provide. Checked before the code or token is consumed, so a fix-and-retry is cheap."""
    if existing:
        return
    if not body.accept_terms:
        raise HTTPException(400, "Please accept the Terms and Privacy Policy and confirm you are 18 or older.")
    if body.role == "astrologer":
        if not get_setting(db, "astrologer_signup_open"):
            raise HTTPException(403, "New astrologer registrations are paused. Please try again later.")
        missing = astrologer_signup_problems(body)
        if missing:
            raise HTTPException(400, "Please add " + ", ".join(missing) + ".")


def finish_sign_in(db: Session, request: Request, existing: User | None, kind: str, contact: str,
                   body: OtpVerify | GoogleLogin, method: str) -> dict:
    """Create the account on first sign-in, then issue a token. Shared by the code and Google flows."""
    user = existing
    is_new = user is None
    if is_new:
        user = User(role=body.role, name=body.name.strip(), terms_accepted_at=utcnow(), **{kind: contact})
        db.add(user)
        db.flush()
        bonus = get_setting(db, "signup_bonus_paise")
        if bonus and body.role == "customer":
            post_wallet(db, user, bonus, "bonus", "Welcome bonus", ref=f"signup:{user.id}")
    if user.is_blocked:
        raise HTTPException(403, "This account has been suspended. Contact support.")
    if user.role == "admin":
        raise HTTPException(403, "Admins sign in with email and password")
    if body.role == "astrologer" and user.role == "customer" and not user.astrologer:
        # Same person can't be both; keep them on the role they registered with.
        raise HTTPException(400, "This number is registered as a customer account")
    if user.role == "astrologer" and not user.astrologer:
        db.add(Astrologer(user_id=user.id, display_name=user.name or "New Astrologer",
                          experience_years=body.experience_years or 0, bio=body.bio.strip(),
                          skills=[x for x in body.skills if x in SKILLS], languages=body.languages))
    # Every sign-in is recorded with its network; a sign-in from a network this account has never used
    # before gets an email, so a stolen code or Google session is noticed quickly.
    ip = client_ip(request)
    if not is_new:
        earlier = (db.query(AuditLog).filter(AuditLog.actor_id == user.id, AuditLog.action == "auth.login")
                   .order_by(AuditLog.id.desc()).limit(50).all())
        if earlier and all((e.detail or {}).get("ip") != ip for e in earlier):
            alert_new_sign_in(user.email, ip, utcnow().strftime("%d %b %Y %H:%M"))
    if is_new:
        audit(db, user, "account.created", user_id=user.id, role=user.role, method=method, ip=ip, name=user.name)
    audit(db, user, "auth.login", user_id=user.id, role=user.role, ip=ip, method=method, new=is_new)
    db.commit()
    db.refresh(user)
    return {"token": create_token(user), "user": user_out(user), "is_new": is_new}


GOOGLE_TOKENINFO = "https://oauth2.googleapis.com/tokeninfo"


def verify_google_token(id_token: str) -> dict:
    """Ask Google who this ID token belongs to. Only tokens minted for our own OAuth clients are accepted."""
    if not settings.google_client_id_list:
        raise HTTPException(503, "Google sign-in isn't set up yet. Please sign in with your email or mobile number.")
    try:
        r = httpx.get(GOOGLE_TOKENINFO, params={"id_token": id_token}, timeout=10)
    except httpx.HTTPError as e:
        log.error("Google tokeninfo failed: %s", e)
        raise HTTPException(503, "We couldn't reach Google right now. Please try again in a minute.")
    if r.status_code != 200:
        raise HTTPException(401, "Google sign-in failed. Please try again.")
    info = r.json()
    if info.get("iss") not in ("https://accounts.google.com", "accounts.google.com") \
            or info.get("aud") not in settings.google_client_id_list \
            or info.get("email_verified") not in (True, "true") or not info.get("email"):
        raise HTTPException(401, "Google sign-in failed. Please try again.")
    return info


@router.post("/google")
def google_login(body: GoogleLogin, request: Request, db: Session = Depends(get_db)):
    """Sign in or register with Google. The account is matched by the verified Google email address."""
    limiter.check(f"verify-ip:{client_ip(request)}", settings.otp_requests_per_ip * 2, OTP_WINDOW)
    info = verify_google_token(body.id_token)
    email = info["email"].strip().lower()
    existing = db.query(User).filter(User.email == email).first()
    if not body.name.strip():
        body.name = (info.get("name") or "").strip()[:120]
    signup_checks(db, existing, body)
    return finish_sign_in(db, request, existing, "email", email, body, "google")


@router.post("/admin-login")
def admin_login(body: AdminLogin, request: Request, db: Session = Depends(get_db)):
    email = body.email.strip().lower()
    ip = client_ip(request)
    check_admin_ip(request)
    # Per-address and per-account throttles: a password guesser is slowed on both axes.
    limiter.check(f"login-ip:{ip}", settings.login_attempts_per_window * 3, LOGIN_WINDOW)
    limiter.check(f"login-acct:{email}", settings.login_attempts_per_window, LOGIN_WINDOW)
    user = db.query(User).filter(User.email == email, User.role == "admin").first()
    if not user or not verify_password(body.password, user.password_hash):
        audit(db, user, "admin.login_failed", email=email, ip=ip)
        db.commit()
        raise HTTPException(401, "Wrong email or password")
    if user.is_blocked:
        raise HTTPException(403, "This account has been suspended")
    if user.totp_secret:
        # Second step: the password was right, now the 6-digit code from the authenticator app.
        if not body.code.strip():
            return {"two_factor_required": True}
        step = totp_match(decrypt_text(user.totp_secret), body.code)
        if step is None or (user.totp_last_step is not None and step <= user.totp_last_step):
            audit(db, user, "admin.login_failed", email=email, ip=ip, reason="wrong 2FA code")
            db.commit()
            raise HTTPException(401, "That code is wrong or already used. Enter the current code from your app.")
        user.totp_last_step = step
    limiter.reset(f"login-acct:{email}")
    earlier = (db.query(AuditLog).filter(AuditLog.actor_id == user.id, AuditLog.action == "admin.login")
               .order_by(AuditLog.id.desc()).limit(50).all())
    new_network = bool(earlier) and all((e.detail or {}).get("ip") != ip for e in earlier)
    if new_network:
        alert_new_sign_in(user.email, ip, utcnow().strftime("%d %b %Y %H:%M"), admin=True)
    audit(db, user, "admin.login", user_id=user.id, role="admin", ip=ip, new_network=new_network)
    db.commit()
    return {"token": create_token(user), "user": user_out(user)}


@router.post("/logout")
def logout(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Sign out of this device. An astrologer also goes offline, so customers aren't offered someone who left."""
    if user.astrologer and user.astrologer.is_online:
        user.astrologer.is_online = False
        audit(db, user, "astrologer.online", user_id=user.id, astrologer_id=user.astrologer.id, online=False, reason="signed out")
    audit(db, user, "auth.logout", user_id=user.id, role=user.role)
    db.commit()
    return {"ok": True}


@router.post("/logout-all")
def logout_all(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Sign this account out of every device, including the one making the call."""
    revoke_all_sessions(user)
    if user.astrologer:
        user.astrologer.is_online = False
    db.query(PushToken).filter_by(user_id=user.id).delete()
    db.query(BrowserPush).filter_by(user_id=user.id).delete()
    audit(db, user, "auth.logout", user_id=user.id, role=user.role, everywhere=True)
    db.commit()
    return {"ok": True}


# One-tap demo accounts from the seed data. Development only: 404 in production.
def demo_allowed(request: Request) -> bool:
    """Demo helpers are for development, and on a shared demo server only for apps that know DEMO_KEY."""
    if settings.is_production or not settings.demo_enabled or settings.razorpay_key_id.startswith("rzp_live_"):
        return False
    if not settings.demo_key:
        # No key set: only this computer (local development), never an internet-facing server.
        return client_ip(request) in ("127.0.0.1", "::1", "localhost", "testclient")
    return secrets.compare_digest(request.headers.get("x-demo-key", ""), settings.demo_key)


def demo_phone(who: str) -> str:
    return settings.demo_customer_phone if who == "customer" else settings.demo_astrologer_phone


def _demo_user(db: Session, who: str) -> User | None:
    if who == "admin":
        return db.query(User).filter(User.email == settings.admin_email.strip().lower(), User.role == "admin").first()
    return db.query(User).filter(User.phone == demo_phone(who)).first()


@router.get("/demo-accounts")
def demo_accounts(request: Request, db: Session = Depends(get_db)):
    if not demo_allowed(request):
        raise HTTPException(404, "Not found")
    out = []
    for who in ("customer", "astrologer", "admin"):
        u = _demo_user(db, who)
        if u:
            name = u.astrologer.display_name if u.astrologer else u.name
            out.append({"who": who, "name": "Master admin" if who == "admin" else name, "contact": u.phone or u.email})
    return out


@router.post("/demo-login")
def demo_login(body: DemoLogin, request: Request, db: Session = Depends(get_db)):
    if not demo_allowed(request):
        raise HTTPException(404, "Not found")
    user = _demo_user(db, body.who)
    if not user:
        raise HTTPException(404, "Demo account not found. Restart with ./demo.sh --fresh")
    audit(db, user, "auth.login", user_id=user.id, role=user.role, ip=client_ip(request), method="demo", new=False)
    db.commit()
    return {"token": create_token(user), "user": user_out(user)}
