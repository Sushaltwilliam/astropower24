"""Database models.

Money is stored as integer paise everywhere (₹20.00 == 2000) so wallet
arithmetic never drifts. The wallet ledger (WalletTxn) is the source of truth;
User.wallet_paise is a cached running balance updated in the same transaction.
"""
from datetime import datetime, timezone

from sqlalchemy import (
    JSON, Boolean, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint, text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    role: Mapped[str] = mapped_column(String(20), default="customer")  # customer | astrologer | admin
    phone: Mapped[str | None] = mapped_column(String(20), unique=True, index=True)
    email: Mapped[str | None] = mapped_column(String(255), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(120), default="")
    password_hash: Mapped[str | None] = mapped_column(String(255))  # admins only
    gender: Mapped[str | None] = mapped_column(String(20))
    birth_date: Mapped[str | None] = mapped_column(String(10))  # YYYY-MM-DD
    birth_time: Mapped[str | None] = mapped_column(String(5))   # HH:MM
    birth_place: Mapped[str | None] = mapped_column(String(160))
    wallet_paise: Mapped[int] = mapped_column(Integer, default=0)
    state: Mapped[str | None] = mapped_column(String(60))    # billing state in India, or "Outside India": decides the GST bucket
    country: Mapped[str | None] = mapped_column(String(60))
    is_blocked: Mapped[bool] = mapped_column(Boolean, default=False)
    # Bumped to sign the account out of every device (password change, block, "sign out everywhere").
    token_version: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    # Admin two-step sign-in: encrypted TOTP secret (None = off) and the last code's time step, so a code can't be reused.
    totp_secret: Mapped[str | None] = mapped_column(String(255))
    totp_last_step: Mapped[int | None] = mapped_column(Integer)
    terms_accepted_at: Mapped[datetime | None] = mapped_column(DateTime)  # Terms + "I am 18 or older"
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime)         # set when the person deletes their account
    daily_horoscope: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))  # morning push opt-in
    referral_code: Mapped[str | None] = mapped_column(String(12), index=True, unique=True)  # shared to invite friends
    referred_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))              # who invited this customer
    elevated_until: Mapped[datetime | None] = mapped_column(DateTime)  # admins: password re-confirmed until then (sensitive actions)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    astrologer: Mapped["Astrologer | None"] = relationship(back_populates="user", uselist=False)


class OtpCode(Base):
    __tablename__ = "otp_codes"

    id: Mapped[int] = mapped_column(primary_key=True)
    contact: Mapped[str] = mapped_column(String(255), index=True)
    code_hash: Mapped[str] = mapped_column(String(128))
    # Remote OTP challenges stay on the server and are bound to this contact.
    provider: Mapped[str | None] = mapped_column(String(32), nullable=True)
    provider_request_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    provider_widget_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    used: Mapped[bool] = mapped_column(Boolean, default=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Astrologer(Base):
    __tablename__ = "astrologers"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True)
    display_name: Mapped[str] = mapped_column(String(120))
    photo_url: Mapped[str] = mapped_column(String(500), default="")
    bio: Mapped[str] = mapped_column(Text, default="")
    skills: Mapped[list] = mapped_column(JSON, default=list)      # ["Vedic", "Tarot"]
    topics: Mapped[list] = mapped_column(JSON, default=list, server_default=text("'[]'"))  # ["Marriage", "Career"]
    languages: Mapped[list] = mapped_column(JSON, default=list)   # ["Hindi", "English"]
    experience_years: Mapped[int] = mapped_column(Integer, default=0)
    chat_rate_paise: Mapped[int] = mapped_column(Integer, default=2000)
    call_rate_paise: Mapped[int] = mapped_column(Integer, default=2000)
    # pending -> approved | rejected | suspended
    status: Mapped[str] = mapped_column(String(20), default="pending")
    kyc_id_type: Mapped[str] = mapped_column(String(40), default="")
    kyc_id_number: Mapped[str] = mapped_column(String(255), default="")  # encrypted at rest (see bank.py)
    kyc_document: Mapped[str] = mapped_column(String(300), default="")  # private file path
    bank_account: Mapped[str] = mapped_column(String(255), default="")  # encrypted at rest (see bank.py)
    bank_ifsc: Mapped[str] = mapped_column(String(20), default="")
    bank_changed_at: Mapped[datetime | None] = mapped_column(DateTime)  # payouts pause for a while after a change
    is_online: Mapped[bool] = mapped_column(Boolean, default=False)
    rating_avg: Mapped[float] = mapped_column(Float, default=0.0)
    rating_count: Mapped[int] = mapped_column(Integer, default=0)
    total_minutes: Mapped[int] = mapped_column(Integer, default=0)
    earnings_paise: Mapped[int] = mapped_column(Integer, default=0)  # lifetime earned (after commission)
    paid_out_paise: Mapped[int] = mapped_column(Integer, default=0)
    # Sponsored placement, switched on by an admin for paying astrologers. Spend is clicks x cost per click.
    ad_active: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    ad_budget_paise: Mapped[int] = mapped_column(Integer, default=0, server_default="0")   # 0 = no cap
    ad_cpc_paise: Mapped[int] = mapped_column(Integer, default=500, server_default="500")  # Rs 5 per click
    # CallerDesk agent for phone calls (kept in step with approval; see callerdesk.sync_member)
    callerdesk_member_id: Mapped[str] = mapped_column(String(20), default="", server_default=text("''"))
    callerdesk_state: Mapped[str] = mapped_column(String(200), default="", server_default=text("''"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    user: Mapped[User] = relationship(back_populates="astrologer")


class WalletTxn(Base):
    __tablename__ = "wallet_txns"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    amount_paise: Mapped[int] = mapped_column(Integer)  # +credit / -debit
    balance_after: Mapped[int] = mapped_column(Integer)
    kind: Mapped[str] = mapped_column(String(30))  # recharge | consultation | refund | bonus | adjustment
    description: Mapped[str] = mapped_column(String(255), default="")
    ref: Mapped[str | None] = mapped_column(String(120), unique=True)  # idempotency key
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class PaymentOrder(Base):
    __tablename__ = "payment_orders"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    provider: Mapped[str] = mapped_column(String(20), default="razorpay")
    provider_order_id: Mapped[str] = mapped_column(String(80), unique=True)
    provider_payment_id: Mapped[str | None] = mapped_column(String(80))
    amount_paise: Mapped[int] = mapped_column(Integer)
    payable_paise: Mapped[int | None] = mapped_column(Integer)  # amount + GST actually charged (for the invoice)
    # GST split for filing: RJ (CGST + SGST), IN (IGST) or INTL, fixed when the order is created.
    tax_region: Mapped[str] = mapped_column(String(8), default="IN", server_default=text("'IN'"))
    tax_state: Mapped[str] = mapped_column(String(60), default="", server_default=text("''"))
    gst_paise: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    cgst_paise: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    sgst_paise: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    igst_paise: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    status: Mapped[str] = mapped_column(String(20), default="created")  # created | paid | failed
    failure_reason: Mapped[str] = mapped_column(String(255), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class PaymentEvent(Base):
    """Every webhook the payment provider delivered, by its event id, so a retried or replayed event is
    recognised and never processed twice."""
    __tablename__ = "payment_events"

    id: Mapped[int] = mapped_column(primary_key=True)
    provider: Mapped[str] = mapped_column(String(20), default="razorpay")
    event_id: Mapped[str] = mapped_column(String(80), unique=True)
    kind: Mapped[str] = mapped_column(String(60), default="")
    order_id: Mapped[str] = mapped_column(String(80), default="", index=True)
    payment_id: Mapped[str] = mapped_column(String(80), default="")
    outcome: Mapped[str] = mapped_column(String(40), default="")  # credited | failed | ignored | unmatched
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)


class Consultation(Base):
    """One chat or voice consultation.

    requested -> active -> ended          (billed on end)
    requested -> rejected | missed | cancelled
    """
    __tablename__ = "consultations"

    id: Mapped[int] = mapped_column(primary_key=True)
    customer_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    astrologer_id: Mapped[int] = mapped_column(ForeignKey("astrologers.id"), index=True)
    kind: Mapped[str] = mapped_column(String(10), default="chat")  # chat | call
    topic: Mapped[str | None] = mapped_column(String(60))  # what the customer wants to ask about, e.g. "Marriage"
    status: Mapped[str] = mapped_column(String(20), default="requested")
    rate_paise: Mapped[int] = mapped_column(Integer)
    commission_percent: Mapped[float] = mapped_column(Float)
    requested_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    started_at: Mapped[datetime | None] = mapped_column(DateTime)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime)
    end_reason: Mapped[str] = mapped_column(String(40), default="")
    billed_seconds: Mapped[int] = mapped_column(Integer, default=0)
    billed_minutes: Mapped[int] = mapped_column(Integer, default=0)
    amount_paise: Mapped[int] = mapped_column(Integer, default=0)
    astrologer_share_paise: Mapped[int] = mapped_column(Integer, default=0)
    refunded: Mapped[bool] = mapped_column(Boolean, default=False)
    call_ref: Mapped[str] = mapped_column(String(120), default="")  # telephony provider call id
    voice_connect_started_at: Mapped[datetime | None] = mapped_column(DateTime)
    voice_room_closed: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text('false'))
    recording_url: Mapped[str] = mapped_column(String(500), default="", server_default=text("''"))  # phone-call recording (admin/astrologer only)
    free_minutes: Mapped[int] = mapped_column(Integer, default=0, server_default="0")  # welcome offer, not billed
    spend_limit_paise: Mapped[int | None] = mapped_column(Integer)  # customer's own cap for this session
    profile_id: Mapped[int | None] = mapped_column(ForeignKey("family_profiles.id"))  # consultation for a family member
    remedies: Mapped[str] = mapped_column(Text, default="", server_default=text("''"))  # astrologer's notes for the customer
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    customer: Mapped[User] = relationship(foreign_keys=[customer_id])
    astrologer: Mapped[Astrologer] = relationship(foreign_keys=[astrologer_id])
    profile: Mapped["FamilyProfile | None"] = relationship()


class Message(Base):
    __tablename__ = "messages"

    id: Mapped[int] = mapped_column(primary_key=True)
    consultation_id: Mapped[int] = mapped_column(ForeignKey("consultations.id"), index=True)
    sender_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))  # None = system
    body: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Testimonial(Base):
    """A testimonial an astrologer brings from a client outside AstroPower24. Added by admins only, shown apart from
    reviews with its source, never counted in ratings. Admins confirm the client agreed to it being shared."""
    __tablename__ = "testimonials"

    id: Mapped[int] = mapped_column(primary_key=True)
    astrologer_id: Mapped[int] = mapped_column(ForeignKey("astrologers.id"), index=True)
    author: Mapped[str] = mapped_column(String(60))          # first name or initials, as the client agreed
    place: Mapped[str] = mapped_column(String(80), default="")
    text: Mapped[str] = mapped_column(Text)
    source: Mapped[str] = mapped_column(String(80))          # e.g. "WhatsApp message", "Google review"
    added_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Review(Base):
    __tablename__ = "reviews"
    __table_args__ = (UniqueConstraint("consultation_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    consultation_id: Mapped[int] = mapped_column(ForeignKey("consultations.id"))
    astrologer_id: Mapped[int] = mapped_column(ForeignKey("astrologers.id"), index=True)
    customer_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    rating: Mapped[int] = mapped_column(Integer)
    comment: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    customer: Mapped[User] = relationship()


class Payout(Base):
    __tablename__ = "payouts"

    id: Mapped[int] = mapped_column(primary_key=True)
    astrologer_id: Mapped[int] = mapped_column(ForeignKey("astrologers.id"), index=True)
    amount_paise: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(20), default="requested")  # requested | paid | rejected
    note: Mapped[str] = mapped_column(String(255), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    processed_at: Mapped[datetime | None] = mapped_column(DateTime)

    astrologer: Mapped[Astrologer] = relationship()


class Ticket(Base):
    __tablename__ = "tickets"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    consultation_id: Mapped[int | None] = mapped_column(ForeignKey("consultations.id"))
    subject: Mapped[str] = mapped_column(String(160))
    message: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), default="open")  # open | resolved
    admin_reply: Mapped[str] = mapped_column(Text, default="")
    refund_requested: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    user: Mapped[User] = relationship()


class SentMessage(Base):
    """One row per login code actually handed to an SMS or email provider, with the cost at that time.

    Holds no personal data, so it is kept (unlike OtpCode) and powers the admin's messaging spend tiles.
    """
    __tablename__ = "sent_messages"

    id: Mapped[int] = mapped_column(primary_key=True)
    channel: Mapped[str] = mapped_column(String(16), index=True)   # sms | email
    provider: Mapped[str] = mapped_column(String(32), default="")
    purpose: Mapped[str] = mapped_column(String(32), default="otp")
    cost_paise: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)


class Setting(Base):
    __tablename__ = "settings"

    key: Mapped[str] = mapped_column(String(60), primary_key=True)
    value: Mapped[dict] = mapped_column(JSON)


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[int] = mapped_column(primary_key=True)
    actor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), index=True)
    action: Mapped[str] = mapped_column(String(80), index=True)
    detail: Mapped[dict] = mapped_column(JSON, default=dict)
    # Tamper evidence: each sealed entry carries the hash of the previous one (security_watch.seal_audit_log).
    prev_hash: Mapped[str | None] = mapped_column(String(64))
    hash: Mapped[str | None] = mapped_column(String(64), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)


class SecurityAlarm(Base):
    """A watchdog alarm: opened when a signal crosses its threshold, resolved by hand or once things are quiet."""
    __tablename__ = "security_alarms"

    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(40), index=True)
    title: Mapped[str] = mapped_column(String(120))
    count: Mapped[int] = mapped_column(Integer, default=0)
    threshold: Mapped[int] = mapped_column(Integer, default=0)
    detail: Mapped[dict] = mapped_column(JSON, default=dict)
    opened_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime, index=True)
    resolved_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    note: Mapped[str] = mapped_column(String(255), default="")


class PushToken(Base):
    """An installed phone app that can receive push notifications for a signed-in user."""
    __tablename__ = "push_tokens"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    token: Mapped[str] = mapped_column(String(255), unique=True)
    platform: Mapped[str] = mapped_column(String(10), default="")
    provider: Mapped[str] = mapped_column(String(10), default="expo", server_default=text("'expo'"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class BrowserPush(Base):
    __tablename__ = "browser_push_subscriptions"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    endpoint: Mapped[str] = mapped_column(String(2048), unique=True)
    keys: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class FamilyProfile(Base):
    """Birth details of someone the customer consults about (spouse, child, parent...)."""
    __tablename__ = "family_profiles"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    relation: Mapped[str] = mapped_column(String(30))
    gender: Mapped[str | None] = mapped_column(String(20))
    birth_date: Mapped[str] = mapped_column(String(10))
    birth_time: Mapped[str | None] = mapped_column(String(5))
    birth_place: Mapped[str | None] = mapped_column(String(160))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Favorite(Base):
    __tablename__ = "favorites"
    __table_args__ = (UniqueConstraint("user_id", "astrologer_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    astrologer_id: Mapped[int] = mapped_column(ForeignKey("astrologers.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class AvailabilityAlert(Base):
    """'Notify me when online': removed once the notification is sent."""
    __tablename__ = "availability_alerts"
    __table_args__ = (UniqueConstraint("user_id", "astrologer_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    astrologer_id: Mapped[int] = mapped_column(ForeignKey("astrologers.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class DailyHoroscope(Base):
    """A horoscope written by the team for one sign and day; overrides the built-in guidance."""
    __tablename__ = "daily_horoscopes"
    __table_args__ = (UniqueConstraint("day", "sign"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    day: Mapped[str] = mapped_column(String(10))   # YYYY-MM-DD (India time)
    sign: Mapped[str] = mapped_column(String(20))  # Mesha, Vrishabha, ...
    text: Mapped[str] = mapped_column(Text)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class AdEvent(Base):
    """One impression or click on a sponsored astrologer. A viewer counts once per astrologer per half hour."""
    __tablename__ = "ad_events"

    id: Mapped[int] = mapped_column(primary_key=True)
    astrologer_id: Mapped[int] = mapped_column(ForeignKey("astrologers.id"), index=True)
    kind: Mapped[str] = mapped_column(String(12))  # impression | click
    placement: Mapped[str] = mapped_column(String(20), default="")  # home | experts
    viewer: Mapped[str] = mapped_column(String(64), default="")  # user id, or a hash of the IP when signed out
    cost_paise: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)


class WaitlistEntry(Base):
    """A customer queued for a busy astrologer. When the astrologer is free, the front of the queue is offered the
    next session and has a few minutes to start it; otherwise the turn passes on. A customer queues for one at a time."""
    __tablename__ = "waitlist"

    id: Mapped[int] = mapped_column(primary_key=True)
    astrologer_id: Mapped[int] = mapped_column(ForeignKey("astrologers.id"), index=True)
    customer_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    kind: Mapped[str] = mapped_column(String(8), default="chat")
    profile_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    topic: Mapped[str | None] = mapped_column(String(60), nullable=True)
    status: Mapped[str] = mapped_column(String(12), default="waiting", index=True)  # waiting | offered | done | left | expired
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    offered_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class SafetyReport(Base):
    """An SOS raised by an astrologer, or a complaint by a customer, about one consultation.

    An SOS does not call emergency services: it creates this timestamped record, alerts the admin team and flags the
    session so they can watch it and keep the transcript for legal protection. Records are never deleted.
    """
    __tablename__ = "safety_reports"

    id: Mapped[int] = mapped_column(primary_key=True)
    consultation_id: Mapped[int] = mapped_column(ForeignKey("consultations.id"), index=True)
    reporter_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    kind: Mapped[str] = mapped_column(String(12))        # sos | complaint
    category: Mapped[str] = mapped_column(String(30))    # threat | abuse | harassment | self_harm | inappropriate | fraud | other
    note: Mapped[str] = mapped_column(Text, default="")
    session_status: Mapped[str] = mapped_column(String(20), default="")  # consultation status when raised
    status: Mapped[str] = mapped_column(String(20), default="open", index=True)  # open | reviewing | resolved
    admin_note: Mapped[str] = mapped_column(Text, default="")
    resolved_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
