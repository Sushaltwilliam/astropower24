from datetime import datetime

from pydantic import BaseModel, Field, model_validator, field_validator

from .bank import bank_number, kyc_number
from .models import Astrologer, Consultation, User


class OtpRequest(BaseModel):
    contact: str = Field(min_length=5, max_length=255, description="Mobile number or email")
    # "login" needs an existing account, "register" needs a new one; omitted allows both.
    purpose: str | None = Field(None, pattern="^(login|register)$")


class OtpVerify(BaseModel):
    contact: str
    code: str = Field(min_length=4, max_length=8)
    role: str = Field("customer", pattern="^(customer|astrologer)$")
    name: str = ""
    # Astrologer sign-up details (ignored for customers and existing accounts)
    experience_years: int | None = Field(None, ge=0, le=80)
    skills: list[str] = Field(default_factory=list, max_length=12)
    languages: list[str] = Field(default_factory=list, max_length=12)
    bio: str = Field("", max_length=1000)
    # New accounts must accept the Terms and Privacy Policy and confirm they are 18 or older.
    accept_terms: bool = False


class GoogleLogin(BaseModel):
    """Sign in or register with a Google account. The ID token comes from Google Sign-In in the app."""
    id_token: str = Field(min_length=20, max_length=4096)
    role: str = Field("customer", pattern="^(customer|astrologer)$")
    name: str = ""
    experience_years: int | None = Field(None, ge=0, le=80)
    skills: list[str] = Field(default_factory=list, max_length=12)
    languages: list[str] = Field(default_factory=list, max_length=12)
    bio: str = Field("", max_length=1000)
    accept_terms: bool = False


class DemoLogin(BaseModel):
    who: str = Field(pattern="^(customer|astrologer|admin)$")


class AdminLogin(BaseModel):
    email: str = Field(max_length=255)
    password: str = Field(max_length=200)
    code: str = Field("", max_length=12)  # authenticator code, when two-step sign-in is on


class TwoFactorEnable(BaseModel):
    password: str = Field(max_length=200)
    secret: str = Field(min_length=16, max_length=64, pattern=r"^[A-Z2-7]+$")
    code: str = Field(max_length=12)


class TwoFactorDisable(BaseModel):
    password: str = Field(max_length=200)
    code: str = Field(max_length=12)


class AccountDelete(BaseModel):
    confirm: bool


class PushTokenIn(BaseModel):
    token: str = Field(min_length=1, max_length=255)
    platform: str = Field("", pattern="^(ios|android|)$")
    provider: str = Field("expo", pattern="^(expo|fcm|fcm-call|apns-voip)$")

    @model_validator(mode="after")
    def valid_token(self):
        import re
        pattern = (r"Expo(nent)?PushToken\[[A-Za-z0-9_-]+\]" if self.provider == "expo"
                   else r"[0-9a-f]{64,200}" if self.provider == "apns-voip" else r"[A-Za-z0-9_:\-]{20,255}")
        expected = {"fcm": "android", "fcm-call": "android", "apns-voip": "ios"}.get(self.provider)
        if not re.fullmatch(pattern, self.token) or (expected and self.platform != expected):
            raise ValueError("Invalid notification token")
        return self


class BrowserPushIn(BaseModel):
    endpoint: str = Field(max_length=2048)
    keys: dict[str, str] = Field(default_factory=dict)

    @field_validator("endpoint")
    @classmethod
    def valid_endpoint(cls, value):
        from urllib.parse import urlsplit
        p = urlsplit(value)
        host = p.hostname or ""
        allowed = host in ("fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com")
        if not allowed or p.scheme != "https" or p.port not in (None, 443) or p.username or p.password or p.fragment:
            raise ValueError("Unsupported browser push endpoint")
        return value

    @field_validator("keys")
    @classmethod
    def valid_keys(cls, value):
        import base64
        if not value:  # unsubscribe only
            return value
        if set(value) != {"auth", "p256dh"}:
            raise ValueError("Invalid browser push keys")
        try:
            decoded = {k: base64.urlsafe_b64decode(v + '=' * (-len(v) % 4)) for k, v in value.items() if len(v) < 150}
            if len(decoded.get('auth', b'')) != 16 or len(decoded.get('p256dh', b'')) != 65:
                raise ValueError()
        except Exception:
            raise ValueError("Invalid browser push keys")
        return value


class TestimonialIn(BaseModel):
    author: str = Field(min_length=1, max_length=60)
    place: str = Field("", max_length=80)
    text: str = Field(min_length=10, max_length=1000)
    source: str = Field(min_length=2, max_length=80)
    consent: bool = False  # the astrologer confirmed the client agreed to it being shared


class PhoneChangeRequest(BaseModel):
    phone: str = Field(min_length=10, max_length=20)


class PhoneChangeVerify(BaseModel):
    phone: str = Field(min_length=10, max_length=20)
    code: str = Field(min_length=4, max_length=8)


class ProfileUpdate(BaseModel):
    name: str | None = Field(None, max_length=120)
    gender: str | None = Field(None, pattern="^(male|female|other|)$")
    birth_date: str | None = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    birth_time: str | None = Field(None, pattern=r"^\d{2}:\d{2}$")
    birth_place: str | None = Field(None, max_length=160)
    email: str | None = Field(None, max_length=255)
    daily_horoscope: bool | None = None


class AstrologerApply(BaseModel):
    display_name: str = Field(min_length=2, max_length=120)
    bio: str = Field("", max_length=2000)
    skills: list[str] = Field(default_factory=list, max_length=12)
    topics: list[str] = Field(default_factory=list, max_length=12)
    languages: list[str] = Field(default_factory=list, max_length=12)
    experience_years: int = Field(0, ge=0, le=80)
    chat_rate_paise: int = Field(2000, ge=100, le=1000000)
    call_rate_paise: int = Field(2000, ge=100, le=1000000)
    photo_url: str = Field("", max_length=500, pattern=r"^(https://.*|)$")
    kyc_id_type: str = Field("", max_length=40)
    kyc_id_number: str = Field("", max_length=60)
    bank_account: str = Field("", max_length=60, pattern=r"^\d{0,60}$")
    bank_ifsc: str = Field("", max_length=20, pattern=r"^([A-Z]{4}0[A-Z0-9]{6}|)$")


# ---- Astrologer panel ----
class OnlineToggle(BaseModel):
    online: bool


class PayoutRequest(BaseModel):
    amount_paise: int = Field(ge=100, le=100_000_000)


class MessageIn(BaseModel):
    body: str = Field(min_length=1, max_length=4000)


# ---- Admin actions: every field is typed and bounded, nothing is set from a raw dict ----
class StatusChange(BaseModel):
    status: str = Field(pattern="^(approved|rejected|suspended|pending)$")
    note: str = Field("", max_length=255)


class AstrologerEdit(BaseModel):
    display_name: str | None = Field(None, min_length=2, max_length=120)
    bio: str | None = Field(None, max_length=2000)
    photo_url: str | None = Field(None, max_length=500, pattern=r"^(https://.*|)$")
    skills: list[str] | None = Field(None, max_length=12)
    languages: list[str] | None = Field(None, max_length=12)
    experience_years: int | None = Field(None, ge=0, le=80)
    chat_rate_paise: int | None = Field(None, ge=100, le=1000000)
    call_rate_paise: int | None = Field(None, ge=100, le=1000000)


class BlockToggle(BaseModel):
    blocked: bool


class WalletAdjust(BaseModel):
    # Larger corrections should be done as two entries by two people; the cap limits a stolen admin session.
    amount_paise: int = Field(ge=-5_000_000, le=5_000_000)
    reason: str = Field(min_length=3, max_length=200)


class RefundRequest(BaseModel):
    note: str = Field("", max_length=255)


class PayoutDecision(BaseModel):
    status: str = Field(pattern="^(paid|rejected)$")
    note: str = Field("", max_length=255)


class TicketReply(BaseModel):
    reply: str = Field(min_length=1, max_length=4000)
    resolve: bool = True


class PasswordChange(BaseModel):
    current: str = Field(max_length=200)
    new: str = Field(max_length=200)


class ConsultationCreate(BaseModel):
    astrologer_id: int
    kind: str = Field("chat", pattern="^(chat|call)$")
    spend_limit_paise: int | None = Field(None, ge=100, le=10_000_000)  # "stop at Rs X"
    profile_id: int | None = None  # consult about a saved family member
    topic: str | None = Field(None, max_length=60, pattern=r"^[A-Za-z][A-Za-z &,'-]*$")  # e.g. "Marriage"


class FamilyProfileIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    relation: str = Field(pattern="^(Spouse|Partner|Son|Daughter|Father|Mother|Brother|Sister|Friend|Other)$")
    gender: str | None = Field(None, pattern="^(male|female|other|)$")
    birth_date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    birth_time: str | None = Field(None, pattern=r"^(\d{2}:\d{2}|)$")
    birth_place: str | None = Field(None, max_length=160)


class Toggle(BaseModel):
    on: bool


class HoroscopesIn(BaseModel):
    day: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    texts: dict[str, str] = Field(max_length=12)  # sign -> text; empty text removes the team's version


class RemediesIn(BaseModel):
    text: str = Field(min_length=3, max_length=2000)


class ReviewCreate(BaseModel):
    rating: int = Field(ge=1, le=5)
    comment: str = ""


class RechargeCreate(BaseModel):
    amount_paise: int = Field(ge=100, le=10_000_000)
    state: str | None = Field(None, max_length=60)  # billing state, or "Outside India"; remembered on the account


class BirthIn(BaseModel):
    date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    time: str = Field("", pattern=r"^(\d{2}:\d{2})?$")


class MatchIn(BaseModel):
    boy: BirthIn
    girl: BirthIn


class AdminReauth(BaseModel):
    password: str = Field(min_length=1, max_length=200)
    code: str = Field("", max_length=12)


class ReferralApply(BaseModel):
    code: str = Field(min_length=4, max_length=12, pattern=r"^[A-Za-z0-9-]+$")


class RechargeVerify(BaseModel):
    razorpay_order_id: str
    razorpay_payment_id: str
    razorpay_signature: str


class TicketCreate(BaseModel):
    subject: str = Field(min_length=3, max_length=160)
    message: str = Field(min_length=3, max_length=4000)
    consultation_id: int | None = None
    refund_requested: bool = False


def user_out(u: User) -> dict:
    return {
        "id": u.id, "role": u.role, "name": u.name, "phone": u.phone, "email": u.email,
        "gender": u.gender, "birth_date": u.birth_date, "birth_time": u.birth_time,
        "birth_place": u.birth_place, "wallet_paise": u.wallet_paise,
        "astrologer_id": u.astrologer.id if u.astrologer else None,
        "astrologer_status": u.astrologer.status if u.astrologer else None,
        "daily_horoscope": bool(u.daily_horoscope), "state": u.state, "country": u.country,
    }


def astrologer_out(a: Astrologer, busy: bool = False, private: bool = False) -> dict:
    out = {
        "id": a.id, "display_name": a.display_name, "photo_url": a.photo_url, "bio": a.bio,
        "skills": a.skills, "topics": a.topics or [], "languages": a.languages, "experience_years": a.experience_years,
        "chat_rate_paise": a.chat_rate_paise, "call_rate_paise": a.call_rate_paise,
        "is_online": a.is_online, "is_busy": busy, "rating_avg": round(a.rating_avg, 2),
        "rating_count": a.rating_count, "total_minutes": a.total_minutes,
    }
    if private:
        out.update({
            "status": a.status, "kyc_id_type": a.kyc_id_type, "kyc_id_number": kyc_number(a),
            "has_kyc_document": bool(a.kyc_document), "bank_account": bank_number(a),
            "bank_ifsc": a.bank_ifsc, "bank_changed_at": iso(a.bank_changed_at), "earnings_paise": a.earnings_paise,
            "paid_out_paise": a.paid_out_paise, "user_id": a.user_id,
            "phone": a.user.phone if a.user else None, "email": a.user.email if a.user else None,
            "created_at": a.created_at.isoformat(),
        })
    return out


def iso(dt: datetime | None) -> str | None:
    return dt.isoformat() + "Z" if dt else None


# A consultation is "open" while it waits, while a voice call connects, and while it is live. The astrologer sees the
# customer's birth details and chart only during these stages.
OPEN_STATUSES = ("requested", "connecting", "active")


def consultation_out(c: Consultation, viewer: User | None = None) -> dict:
    out = {
        "id": c.id, "kind": c.kind, "status": c.status, "rate_paise": c.rate_paise,
        "requested_at": iso(c.requested_at), "started_at": iso(c.started_at), "ended_at": iso(c.ended_at),
        "end_reason": c.end_reason, "billed_minutes": c.billed_minutes, "billed_seconds": c.billed_seconds,
        "amount_paise": c.amount_paise, "refunded": c.refunded,
        "astrologer": {"id": c.astrologer.id, "display_name": c.astrologer.display_name,
                       "photo_url": c.astrologer.photo_url},
        "customer": {"id": c.customer.id, "name": c.customer.name or "Customer"},
        "topic": c.topic, "free_minutes": c.free_minutes, "spend_limit_paise": c.spend_limit_paise, "remedies": c.remedies or "",
        "for_profile": {"name": c.profile.name, "relation": c.profile.relation} if c.profile else None,
    }
    # Birth details go to the astrologer only while the consultation is open; the customer and admins always see them.
    # A consultation about a family member carries that person's birth details instead of the customer's.
    if c.status in OPEN_STATUSES or (viewer is not None and (viewer.id == c.customer_id or viewer.role == "admin")):
        who = c.profile or c.customer
        out["customer"].update({"gender": who.gender, "birth_date": who.birth_date,
                                "birth_time": who.birth_time, "birth_place": who.birth_place})
    if (getattr(c, "call_ref", "") or "").startswith("cd-"):
        from .config import settings
        out["call_mode"] = "phone"
        out["call_from"] = settings.callerdesk_deskphone  # the masked number both phones show
    if viewer is not None and viewer.role in ("astrologer", "admin"):
        out["astrologer_share_paise"] = c.astrologer_share_paise
        out["has_recording"] = bool(getattr(c, "recording_url", ""))
    return out



def family_out(f) -> dict:
    return {"id": f.id, "name": f.name, "relation": f.relation, "gender": f.gender,
            "birth_date": f.birth_date, "birth_time": f.birth_time, "birth_place": f.birth_place}
