"""Outgoing messages: login codes by SMS, email (Brevo or SMTP), and push notifications to the phone apps.

All are switched on by configuration only (see backend/.env.example):
  SMS   - SMS_PROVIDER=msg91 (India, DLT template) or twilio
  Email - BREVO_API_KEY (transactional API) or SMTP_HOST (any relay, including Brevo's)
  Push  - works as soon as the apps are built with an EAS project id; EXPO_ACCESS_TOKEN is optional

Push messages never carry birth details, chat text or amounts beyond what is needed,
because they show on the lock screen.
"""
import logging
import smtplib
import threading
from email.message import EmailMessage

import httpx
from fastapi import HTTPException
from sqlalchemy.orm import Session

from .config import settings
from .db import SessionLocal
from .models import PushToken, BrowserPush
from .push_delivery import deliver_browser, deliver_fcm, deliver_fcm_call, deliver_voip

log = logging.getLogger("astropower24.notify")


# ---- SMS -------------------------------------------------------------------
def sms_configured() -> bool:
    if settings.sms_provider == "msg91_widget":
        return bool(settings.msg91_auth_key.strip() and settings.msg91_widget_id.strip())
    return settings.sms_provider in ("msg91", "twilio")


def send_sms_otp(phone: str, code: str) -> None:
    """Send a login code to an E.164 number (+91...). Raises 503 when the provider refuses."""
    try:
        if settings.sms_provider == "msg91":
            # Flow API with a DLT-approved template that contains the variable ##otp##.
            r = httpx.post("https://control.msg91.com/api/v5/flow",
                           headers={"authkey": settings.msg91_auth_key, "accept": "application/json"},
                           json={"template_id": settings.msg91_template_id, "short_url": "0",
                                 "recipients": [{"mobiles": phone.lstrip("+"), "otp": code}]},
                           timeout=10)
        elif settings.sms_provider == "twilio":
            r = httpx.post(f"https://api.twilio.com/2010-04-01/Accounts/{settings.twilio_account_sid}/Messages.json",
                           auth=(settings.twilio_account_sid, settings.twilio_auth_token),
                           data={"To": phone, "From": settings.twilio_from,
                                 "Body": f"{code} is your AstroPower24 login code. It expires in "
                                         f"{settings.otp_ttl_minutes} minutes. Never share it with anyone."},
                           timeout=10)
        else:
            raise HTTPException(503, "Text messages aren't set up yet. Please sign in with your email.")
        r.raise_for_status()
    except httpx.HTTPError as e:
        # Log the failure, never the code.
        log.error("SMS to %s***%s failed: %s", phone[:4], phone[-2:], e)
        raise HTTPException(503, "We couldn't send the code right now. Please try again in a minute.")


# ---- Push ------------------------------------------------------------------
EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send"


def _deliver(messages: list[dict]) -> None:
    """Send to Expo's push service (which relays to FCM and APNs) and drop tokens of uninstalled apps."""
    headers = {"accept": "application/json", "content-type": "application/json"}
    if settings.expo_access_token:
        headers["authorization"] = f"Bearer {settings.expo_access_token}"
    try:
        for i in range(0, len(messages), 100):  # Expo accepts up to 100 per request
            batch = messages[i:i + 100]
            r = httpx.post(EXPO_PUSH_URL, json=batch, headers=headers, timeout=10)
            r.raise_for_status()
            dead = [m["to"] for m, t in zip(batch, r.json().get("data", []))
                    if t.get("status") == "error" and (t.get("details") or {}).get("error") == "DeviceNotRegistered"]
            if dead:
                with SessionLocal() as db:
                    db.query(PushToken).filter(PushToken.token.in_(dead)).delete(synchronize_session=False)
                    db.commit()
    except Exception as e:  # a push failure must never break the request that caused it
        log.warning("push delivery failed: %s", e)


def push(db: Session, user_ids: list[int], title: str, body: str, url: str = "", urgent: bool = False,
         ringing: bool = False) -> None:
    """Notify every device of these users. Returns immediately; delivery happens in the background.
    ringing=True: ring() already rings call-capable phones, so skip those to avoid a second alert."""
    if not settings.push_enabled:
        return
    rows = db.query(PushToken).filter(PushToken.user_id.in_(user_ids)).all()
    if ringing:
        has_voip = {t.user_id for t in rows if t.provider == 'apns-voip'}
        rows = [t for t in rows if t.provider != 'fcm-call' and not (t.provider == 'expo' and t.platform == 'ios' and t.user_id in has_voip)]
    tokens = [t.token for t in rows if t.provider == 'expo']
    messages = [{"to": t, "title": title, "body": body, "data": {"url": url}, "sound": "default",
                 "priority": "high" if urgent else "default", "channelId": "requests" if urgent else "default"}
                for t in tokens]
    if messages:
        threading.Thread(target=_deliver, args=(messages,), daemon=True).start()
    fcm = [{"to": t.token, "user_id": t.user_id, "title": title, "body": body, "data": {"url": url},
            "priority": "high" if urgent else "default", "channelId": "requests" if urgent else "default"}
           for t in rows if t.provider in ('fcm', 'fcm-call')]
    if fcm:
        threading.Thread(target=deliver_fcm, args=(fcm,), daemon=True).start()
    browser = [{"subscription_id": row.id, "user_id": row.user_id, "title": title, "body": body, "url": url, "urgent": urgent}
               for row in db.query(BrowserPush).filter(BrowserPush.user_id.in_(user_ids))]
    if browser:
        threading.Thread(target=deliver_browser, args=(browser,), daemon=True).start()



def _call_targets(db: Session, user_id: int):
    rows = db.query(PushToken).filter(PushToken.user_id == user_id, PushToken.provider.in_(('apns-voip', 'fcm-call'))).all()
    return [t for t in rows if t.provider == 'apns-voip'], [t for t in rows if t.provider == 'fcm-call']


def ring(db: Session, user_id: int, consultation_id: int, caller_name: str) -> None:
    """Show an incoming-call screen on the astrologer's phones (CallKit on iOS, full-screen on Android),
    even when the app is closed or the phone is locked."""
    if not settings.push_enabled:
        return
    voip, android = _call_targets(db, user_id)
    data = {"type": "call_request", "consultation_id": str(consultation_id), "caller_name": caller_name[:60]}
    if voip:
        threading.Thread(target=deliver_voip, args=([{"to": t.token, "user_id": t.user_id, "payload": data} for t in voip],), daemon=True).start()
    if android:
        threading.Thread(target=deliver_fcm_call, args=([{"to": t.token, "user_id": t.user_id, "data": data} for t in android],), daemon=True).start()


def stop_ringing(db: Session, user_id: int, consultation_id: int) -> None:
    """The customer cancelled or nobody answered: stop the ringing. Not sent after an accept or a decline,
    because the phone that answered or declined has already stopped, and on iOS every VoIP push must show a call."""
    if not settings.push_enabled:
        return
    voip, android = _call_targets(db, user_id)
    data = {"type": "call_cancel", "consultation_id": str(consultation_id)}
    if voip:
        threading.Thread(target=deliver_voip, args=([{"to": t.token, "user_id": t.user_id, "payload": data} for t in voip],), daemon=True).start()
    if android:
        threading.Thread(target=deliver_fcm_call, args=([{"to": t.token, "user_id": t.user_id, "data": data} for t in android],), daemon=True).start()

# ---- Email -----------------------------------------------------------------
BREVO_URL = "https://api.brevo.com/v3/smtp/email"


def email_configured() -> bool:
    return settings.email_configured


def send_email(to: str, subject: str, body: str) -> None:
    """Plain-text email. Brevo's API when BREVO_API_KEY is set, else SMTP with STARTTLS.
    Raises on failure; callers decide whether that matters (login codes do, notices don't)."""
    if settings.brevo_api_key:
        headers = {"api-key": settings.brevo_api_key, "accept": "application/json"}
        payload = {"sender": {"email": settings.smtp_from, "name": settings.smtp_from_name},
                   "to": [{"email": to}], "subject": subject, "textContent": body}
        if settings.brevo_source_address:
            # Keep requests on the address family authorized in Brevo. In particular,
            # an IPv4 allowlist must not accidentally send through the VPS's IPv6 address.
            transport = httpx.HTTPTransport(local_address=settings.brevo_source_address)
            with httpx.Client(transport=transport, timeout=15) as client:
                r = client.post(BREVO_URL, headers=headers, json=payload)
        else:
            r = httpx.post(BREVO_URL, headers=headers, json=payload, timeout=15)
        r.raise_for_status()
        return
    msg = EmailMessage()
    msg["Subject"], msg["From"], msg["To"] = subject, f"{settings.smtp_from_name} <{settings.smtp_from}>", to
    msg.set_content(body)
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=15) as s:
        s.starttls()
        if settings.smtp_user:
            s.login(settings.smtp_user, settings.smtp_password)
        s.send_message(msg)


def email_notice(to: str | None, subject: str, body: str) -> None:
    """A copy of an important notification by email, sent in the background. Failures are logged, never raised:
    the push notification and the in-app state are the source of truth."""
    if not to or not email_configured():
        return

    def run():
        try:
            send_email(to, subject, body + "\n\n— AstroPower24\nThis is an automatic message; replies are not read. "
                       "Use Help & support in the app.")
        except Exception as e:
            log.warning("email notice to %s*** failed: %s", to[:3], e)
    threading.Thread(target=run, daemon=True).start()


def alert_admin(subject: str, body: str) -> None:
    """Something the owner should know about right away (money or security). Email, never raises."""
    email_notice(settings.admin_email, f"[AstroPower24 alert] {subject}", body)


def alert_new_sign_in(email: str | None, ip: str, when: str, admin: bool = False) -> None:
    """Tell a person their account was just used from a new network, so a stolen code or password is noticed fast."""
    if admin:
        email_notice(email, "New sign-in to the AstroPower24 admin portal",
                     f"Your admin account was just used from a new network.\n\nAddress: {ip}\nTime (UTC): {when}\n\n"
                     "If this was you, there is nothing to do.\nIf it wasn't, sign in now, change your password in "
                     "Settings (this signs out every other session) and turn on two-step sign-in.")
    else:
        email_notice(email, "New sign-in to your AstroPower24 account",
                     f"Your account was just signed in from a new network.\n\nAddress: {ip}\nTime (UTC): {when}\n\n"
                     "If this was you, there is nothing to do.\nIf it wasn't, open the app, go to Me and tap "
                     "\"Sign out of all devices\", then raise a ticket in Help & support.")
