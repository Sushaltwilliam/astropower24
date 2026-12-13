"""Astrologer app: onboarding/KYC, online status, incoming requests, earnings, payouts."""
import os
import secrets

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy import update
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..bank import bank_number, kyc_number, set_bank_account, set_kyc_number
from datetime import timedelta

from ..models import Astrologer, Consultation, Payout, Review, User, utcnow
from ..notify import alert_admin, email_notice
from ..payments_safety import payout_block_reason
from ..schemas import AstrologerApply, OnlineToggle, PayoutRequest, astrologer_out, consultation_out, iso
from ..security import require_role
from ..services import audit, get_setting, notify_available, remove_document, write_document
from .catalog import TOPICS

router = APIRouter(prefix="/panel", tags=["astrologer panel"])
astrologer_only = require_role("astrologer")

ALLOWED_DOCS = {".jpg", ".jpeg", ".png", ".pdf"}
MAX_DOC_BYTES = 5 * 1024 * 1024
# The file's first bytes must match its extension; a renamed script or HTML page is refused.
MAGIC = {".jpg": (b"\xff\xd8\xff",), ".jpeg": (b"\xff\xd8\xff",), ".png": (b"\x89PNG\r\n\x1a\n",), ".pdf": (b"%PDF-",)}


@router.get("/profile")
def profile(user: User = Depends(astrologer_only), db: Session = Depends(get_db)):
    from .catalog import follower_counts
    return {**astrologer_out(user.astrologer, private=True), "followers": follower_counts(db, user.astrologer.id).get(user.astrologer.id, 0)}


@router.put("/profile")
def apply(body: AstrologerApply, user: User = Depends(astrologer_only), db: Session = Depends(get_db)):
    a = user.astrologer
    data = body.model_dump()
    if a.status == "approved":
        # Approved experts may tweak their public profile and rates; identity fields are locked.
        for locked in ("kyc_id_type", "kyc_id_number"):
            data.pop(locked)
    data["topics"] = [t for t in data.get("topics", []) if t in TOPICS]
    new_number, old_number, old_ifsc = data.pop("bank_account"), bank_number(a), a.bank_ifsc
    new_kyc = data.pop("kyc_id_number", None)
    for k, v in data.items():
        setattr(a, k, v)
    if new_kyc is not None and new_kyc != kyc_number(a):
        set_kyc_number(a, new_kyc)
    if new_number != old_number or a.bank_ifsc != old_ifsc:
        set_bank_account(a, new_number)
        if old_number or old_ifsc:
            # A changed payout account is the classic takeover move: pause payouts, tell both the expert and the owner.
            a.bank_changed_at = utcnow()
            audit(db, user, "bank.changed", user_id=user.id, astrologer_id=a.id, ending=new_number[-4:], previous_ending=old_number[-4:])
            email_notice(user.email, "Your payout bank details were changed",
                         f"The bank account for your AstroPower24 payouts was changed to one ending {new_number[-4:]}. "
                         "Payouts are paused for 48 hours after a change. If you did not do this, sign out of all devices "
                         "from your profile and contact support immediately.")
            alert_admin("Expert changed payout bank details",
                        f"{a.display_name} (expert #{a.id}) changed the payout account to one ending {new_number[-4:]}. "
                        "Their payouts are paused for 48 hours; check with them before approving the next one.")
        else:
            audit(db, user, "bank.added", user_id=user.id, astrologer_id=a.id, ending=new_number[-4:])
    resubmitted = a.status == "rejected"
    if a.status == "rejected":
        a.status = "pending"  # resubmission goes back into the approval queue
    user.name = user.name or body.display_name
    audit(db, user, "astrologer.profile", user_id=user.id, astrologer_id=a.id, status=a.status, resubmitted=resubmitted)
    db.commit()
    return astrologer_out(a, private=True)


@router.post("/kyc-document")
async def upload_kyc(file: UploadFile = File(...), user: User = Depends(astrologer_only), db: Session = Depends(get_db)):
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in ALLOWED_DOCS:
        raise HTTPException(400, "Upload a JPG, PNG or PDF")
    data = await file.read(MAX_DOC_BYTES + 1)
    if len(data) > MAX_DOC_BYTES:
        raise HTTPException(400, "File must be under 5 MB")
    if not data.startswith(MAGIC[ext]):
        raise HTTPException(400, "That file doesn't look like a JPG, PNG or PDF")
    if user.astrologer.status == "approved":
        raise HTTPException(403, "Your identity is already verified. Contact support to change it.")
    # Encrypted on disk, under a name chosen by the server (never the client's filename).
    path = write_document(os.path.join(settings.uploads_dir, "kyc"), f"{user.astrologer.id}-{secrets.token_hex(8)}", ext, data)
    old = user.astrologer.kyc_document
    user.astrologer.kyc_document = path
    remove_document(old)  # keep only the latest document on disk
    audit(db, user, "kyc.uploaded", user_id=user.id, astrologer_id=user.astrologer.id, replaced=bool(old))
    db.commit()
    return {"ok": True}


@router.post("/online")
def set_online(body: OnlineToggle, user: User = Depends(astrologer_only), db: Session = Depends(get_db)):
    a = user.astrologer
    if a.status != "approved":
        raise HTTPException(403, "Your profile is awaiting admin approval")
    changed = a.is_online != body.online
    a.is_online = body.online
    if a.is_online:
        notify_available(db, a)
    if changed:
        audit(db, user, "astrologer.online", user_id=user.id, astrologer_id=a.id, online=a.is_online)
    db.commit()
    return {"is_online": a.is_online}


@router.get("/requests")
def incoming(user: User = Depends(astrologer_only), db: Session = Depends(get_db)):
    rows = (db.query(Consultation)
            .filter(Consultation.astrologer_id == user.astrologer.id, Consultation.status.in_(["requested", "connecting", "active"]))
            .order_by(Consultation.id).all())
    return [consultation_out(c, user) for c in rows]


@router.get("/earnings")
def earnings(user: User = Depends(astrologer_only), db: Session = Depends(get_db)):
    a = user.astrologer
    ended = (db.query(Consultation).filter(Consultation.astrologer_id == a.id, Consultation.status == "ended")
             .order_by(Consultation.created_at.desc(), Consultation.id.desc()).limit(100).all())
    payouts = db.query(Payout).filter_by(astrologer_id=a.id).order_by(Payout.created_at.desc(), Payout.id.desc()).all()
    pending = sum(p.amount_paise for p in payouts if p.status == "requested")
    # The last 14 days, per India-time day, plus the hour of day this expert's sessions most often start.
    ist = timedelta(hours=5, minutes=30)
    now = utcnow()
    today = (now + ist).date()
    days = {(today - timedelta(days=i)).isoformat(): {"date": (today - timedelta(days=i)).isoformat(), "paise": 0, "minutes": 0, "sessions": 0}
            for i in range(13, -1, -1)}
    hours = [0] * 24
    for c in db.query(Consultation).filter(Consultation.astrologer_id == a.id, Consultation.status == "ended",
                                           Consultation.ended_at >= now - timedelta(days=30)).all():
        key = (c.ended_at + ist).date().isoformat()
        if key in days and not c.refunded:
            days[key]["paise"] += c.astrologer_share_paise
            days[key]["minutes"] += c.billed_minutes
            days[key]["sessions"] += 1
        if c.started_at:
            hours[(c.started_at + ist).hour] += 1
    week = [d for d in days.values() if d["date"] >= (today - timedelta(days=6)).isoformat()]
    recent_ratings = [r.rating for r in db.query(Review).filter(Review.astrologer_id == a.id, Review.created_at >= now - timedelta(days=7)).all()]
    return {
        "daily": list(days.values()),
        "week_paise": sum(d["paise"] for d in week),
        "week_sessions": sum(d["sessions"] for d in week),
        "week_minutes": sum(d["minutes"] for d in week),
        "best_hour": max(range(24), key=lambda h: hours[h]) if any(hours) else None,
        "rating_week": round(sum(recent_ratings) / len(recent_ratings), 1) if recent_ratings else None,
        "reviews_week": len(recent_ratings),
        "earnings_paise": a.earnings_paise,
        "paid_out_paise": a.paid_out_paise,
        "available_paise": a.earnings_paise - a.paid_out_paise - pending,
        "pending_payout_paise": pending,
        "total_minutes": a.total_minutes,
        # Session time and what it earns per hour, lifetime and this week.
        "hours_logged": round(a.total_minutes / 60, 1),
        "per_hour_paise": int(a.earnings_paise / (a.total_minutes / 60)) if a.total_minutes else 0,
        "week_per_hour_paise": (int(sum(d["paise"] for d in week) / (sum(d["minutes"] for d in week) / 60))
                                if sum(d["minutes"] for d in week) else 0),
        "sessions": [{"id": c.id, "kind": c.kind, "customer_name": c.customer.name or "Customer",
                      "minutes": c.billed_minutes, "share_paise": 0 if c.refunded else c.astrologer_share_paise,
                      "refunded": c.refunded, "ended_at": iso(c.ended_at)} for c in ended],
        "payouts": [{"id": p.id, "amount_paise": p.amount_paise, "status": p.status, "note": p.note,
                     "created_at": iso(p.created_at)} for p in payouts],
    }


@router.post("/payouts")
def request_payout(body: PayoutRequest, user: User = Depends(astrologer_only), db: Session = Depends(get_db)):
    a = user.astrologer
    # Two quick taps can't both pass the checks below: the no-op UPDATE takes SQLite's write lock first
    # (with_for_update alone does nothing on SQLite), FOR UPDATE does it on PostgreSQL.
    db.execute(update(Astrologer).where(Astrologer.id == a.id).values(paid_out_paise=Astrologer.paid_out_paise)
               .execution_options(synchronize_session=False))
    db.refresh(a, with_for_update=True)
    if a.status != "approved":
        raise HTTPException(403, "Payouts open once your profile is approved")
    if not (a.bank_account and a.bank_ifsc):
        raise HTTPException(400, "Add your bank account in your profile first")
    blocked = payout_block_reason(db, a)
    if blocked:
        audit(db, user, "payout.blocked", user_id=user.id, astrologer_id=a.id, amount_paise=body.amount_paise, reason="bank details changed recently")
        db.commit()
        raise HTTPException(403, blocked)
    if db.query(Payout).filter_by(astrologer_id=a.id, status="requested").first():
        raise HTTPException(409, "You already have a payout request waiting. It is processed within two working days.")
    amount = body.amount_paise
    info = earnings(user, db)
    minimum = get_setting(db, "min_payout_paise")
    if amount < minimum or amount > info["available_paise"]:
        raise HTTPException(400, f"Request between ₹{minimum / 100:.0f} and ₹{info['available_paise'] / 100:.2f}")
    db.add(Payout(astrologer_id=a.id, amount_paise=amount))
    audit(db, user, "payout.requested", user_id=user.id, astrologer_id=a.id, amount_paise=amount)
    db.commit()
    return {"ok": True}


@router.get("/reviews")
def my_reviews(user: User = Depends(astrologer_only), db: Session = Depends(get_db)):
    """Every review this astrologer has received, with who wrote it and the session it came from."""
    a = user.astrologer
    rows = (db.query(Review, Consultation).join(Consultation, Consultation.id == Review.consultation_id)
            .filter(Review.astrologer_id == a.id)
            .order_by(Review.created_at.desc(), Review.id.desc()).limit(500).all())
    week_ago = utcnow() - timedelta(days=7)
    ratings = [r.rating for r, _c in rows]
    return {
        "summary": {
            "average": round(sum(ratings) / len(ratings), 2) if ratings else None,
            "count": len(ratings),
            "this_week": sum(1 for r, _c in rows if r.created_at >= week_ago),
            "by_stars": {str(s): ratings.count(s) for s in (5, 4, 3, 2, 1)},
        },
        "reviews": [{
            "id": r.id, "rating": r.rating, "comment": r.comment or "", "created_at": iso(r.created_at),
            "customer_name": r.customer.name or "Customer", "consultation_id": c.id, "via": c.kind,
            "minutes": c.billed_minutes, "topic": c.topic,
        } for r, c in rows],
    }
