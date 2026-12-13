"""SOS for astrologers and complaints for customers, and the admin queue that reviews them."""
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Consultation, SafetyReport, User, utcnow
from ..notify import alert_admin, push
from ..schemas import iso
from ..security import current_user, limiter, require_role
from ..services import audit

router = APIRouter(tags=["safety"])
admin_only = require_role("admin")

SOS_CATEGORIES = {"threat", "abuse", "harassment", "self_harm", "other"}
COMPLAINT_CATEGORIES = {"abuse", "harassment", "inappropriate", "fraud", "asked_off_platform", "other"}
LABEL = {"threat": "Threat to life or safety", "abuse": "Abusive language", "harassment": "Harassment",
         "self_harm": "Risk of self-harm", "inappropriate": "Inappropriate behaviour", "fraud": "Fraud or scam",
         "asked_off_platform": "Asked to pay or talk outside the app", "other": "Other"}
WINDOW = timedelta(days=7)  # a report can be raised during the session or within a week of it


class ReportIn(BaseModel):
    category: str = Field(max_length=30)
    note: str = Field("", max_length=2000)


def _consultation(db: Session, cid: int) -> Consultation:
    c = db.get(Consultation, cid)
    if not c:
        raise HTTPException(404, "Consultation not found")
    if c.ended_at and utcnow() - c.ended_at > WINDOW:
        raise HTTPException(400, "This session is too old to report here. Raise a ticket from Help & support.")
    return c


def _admins(db: Session) -> list[int]:
    return [u.id for u in db.query(User).filter(User.role == "admin", User.is_blocked.is_(False))]


def report_out(r: SafetyReport, db: Session) -> dict:
    c = db.get(Consultation, r.consultation_id)
    reporter = db.get(User, r.reporter_id)
    return {
        "id": r.id, "kind": r.kind, "category": r.category, "category_label": LABEL.get(r.category, r.category), "note": r.note,
        "status": r.status, "admin_note": r.admin_note, "created_at": iso(r.created_at), "resolved_at": iso(r.resolved_at),
        "session_status": r.session_status, "consultation_id": r.consultation_id,
        "kind_of_session": c.kind if c else None, "consultation_status": c.status if c else None,
        "customer": {"id": c.customer_id, "name": c.customer.name or "Customer"} if c else None,
        "astrologer": {"id": c.astrologer_id, "name": c.astrologer.display_name} if c else None,
        "reporter": {"id": r.reporter_id, "name": (reporter.name if reporter else "") or "", "role": reporter.role if reporter else ""},
    }


@router.post("/consultations/{cid}/sos")
def sos(cid: int, body: ReportIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Astrologer's SOS: a logged, timestamped record and an instant alert to the admin team. No emergency call."""
    c = _consultation(db, cid)
    if user.role != "astrologer" or not user.astrologer or c.astrologer_id != user.astrologer.id:
        raise HTTPException(403, "Only the astrologer in this session can raise an SOS")
    if body.category not in SOS_CATEGORIES:
        raise HTTPException(400, "Choose what is happening")
    limiter.check(f"sos:{user.id}", 10, 3600)
    r = SafetyReport(consultation_id=c.id, reporter_id=user.id, kind="sos", category=body.category, note=body.note.strip(),
                     session_status=c.status)
    db.add(r)
    audit(db, user, "safety.sos", consultation_id=c.id, category=body.category, session_status=c.status)
    db.commit()
    title = f"SOS from {c.astrologer.display_name}"
    text = f"{LABEL[body.category]} in {c.kind} #{c.id} with {c.customer.name or 'a customer'}. Open the safety queue."
    push(db, _admins(db), title, text, "/admin-safety")
    alert_admin(title, f"{text}\n\nRaised at {r.created_at:%Y-%m-%d %H:%M} UTC.\nNote from the astrologer: {r.note or '(none)'}\n"
                       "The session transcript is kept. Review it in the admin portal under Safety.")
    return report_out(r, db)


@router.post("/consultations/{cid}/complaint")
def complaint(cid: int, body: ReportIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Customer's complaint about the astrologer's behaviour. Separate from refunds and from the astrologer SOS."""
    c = _consultation(db, cid)
    if c.customer_id != user.id:
        raise HTTPException(403, "Only the customer in this session can file a complaint")
    if body.category not in COMPLAINT_CATEGORIES:
        raise HTTPException(400, "Choose what happened")
    limiter.check(f"complaint:{user.id}", 10, 3600)
    r = SafetyReport(consultation_id=c.id, reporter_id=user.id, kind="complaint", category=body.category, note=body.note.strip(),
                     session_status=c.status)
    db.add(r)
    audit(db, user, "safety.complaint", consultation_id=c.id, astrologer_id=c.astrologer_id, category=body.category)
    db.commit()
    push(db, _admins(db), f"Complaint about {c.astrologer.display_name}", f"{LABEL[body.category]} · {c.kind} #{c.id}", "/admin-safety")
    alert_admin(f"Complaint about {c.astrologer.display_name}",
                f"{LABEL[body.category]} in {c.kind} #{c.id}, from {user.name or 'a customer'}.\nNote: {r.note or '(none)'}")
    return report_out(r, db)


@router.get("/admin/safety")
def safety_queue(status: str = "open", _: User = Depends(admin_only), db: Session = Depends(get_db)):
    q = db.query(SafetyReport)
    if status in ("open", "reviewing", "resolved"):
        q = q.filter(SafetyReport.status == status)
    elif status == "unresolved":
        q = q.filter(SafetyReport.status != "resolved")
    rows = q.order_by(SafetyReport.kind.desc(), SafetyReport.created_at.desc()).limit(200).all()  # sos before complaint
    counts = {s: db.query(SafetyReport).filter(SafetyReport.status == s).count() for s in ("open", "reviewing", "resolved")}
    return {"counts": counts, "reports": [report_out(r, db) for r in rows]}


class ReportUpdate(BaseModel):
    status: str = Field(pattern="^(open|reviewing|resolved)$")
    admin_note: str = Field("", max_length=2000)


@router.patch("/admin/safety/{rid}")
def update_report(rid: int, body: ReportUpdate, admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    r = db.get(SafetyReport, rid)
    if not r:
        raise HTTPException(404, "Report not found")
    r.status, r.admin_note = body.status, body.admin_note.strip()
    if body.status == "resolved":
        r.resolved_by, r.resolved_at = admin.id, utcnow()
    audit(db, admin, "safety.update", report_id=rid, status=body.status)
    db.commit()
    return report_out(r, db)


def age_on(birth_date: str | None, today: date | None = None) -> int | None:
    if not birth_date:
        return None
    try:
        b = date.fromisoformat(birth_date)
    except ValueError:
        return None
    t = today or date.today()
    return t.year - b.year - ((t.month, t.day) < (b.month, b.day))
