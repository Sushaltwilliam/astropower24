"""Public astrologer discovery: list, search, filter, profile, reviews."""
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Astrologer, Consultation, Favorite, Review, Testimonial, utcnow
from ..schemas import astrologer_out, iso

router = APIRouter(prefix="/astrologers", tags=["astrologers"])

SKILLS = ["Vedic", "Tarot", "Numerology", "Vastu", "KP", "Prashna", "Palmistry", "Face Reading", "Lal Kitab", "Nadi", "Jaimini"]
# What customers come with, in their words; astrologers pick the ones they handle.
TOPICS = ["Marriage", "Love", "Career", "Money", "Health", "Family", "Education", "Business", "Legal"]


def follower_counts(db: Session, astrologer_id: int | None = None) -> dict[int, int]:
    """How many customers follow each astrologer: shown on cards and profiles as a trust signal."""
    q = db.query(Favorite.astrologer_id, func.count(Favorite.id))
    if astrologer_id is not None:
        q = q.filter(Favorite.astrologer_id == astrologer_id)
    return dict(q.group_by(Favorite.astrologer_id).all())


def session_stats(db: Session) -> dict[int, dict]:
    """Completed sessions per astrologer: how many, and minutes by channel. One grouped query."""
    rows = (db.query(Consultation.astrologer_id, Consultation.kind, func.count(Consultation.id), func.coalesce(func.sum(Consultation.billed_minutes), 0))
            .filter(Consultation.status == "ended").group_by(Consultation.astrologer_id, Consultation.kind).all())
    out: dict[int, dict] = {}
    for aid, kind, n, minutes in rows:
        d = out.setdefault(aid, {"total_consultations": 0, "chat_minutes": 0, "call_minutes": 0})
        d["total_consultations"] += n
        d["call_minutes" if kind == "call" else "chat_minutes"] += int(minutes or 0)
    return out


EMPTY_STATS = {"total_consultations": 0, "chat_minutes": 0, "call_minutes": 0}


def busy_ids(db: Session) -> set[int]:
    rows = db.query(Consultation.astrologer_id).filter(Consultation.status.in_(("connecting", "active"))).all()
    return {r[0] for r in rows}


@router.get("/skills")
def skills():
    return SKILLS


@router.get("/topics")
def topics():
    return TOPICS


@router.get("")
def list_astrologers(q: str = "", skill: str = "", topic: str = "", language: str = "", online: bool = False,
                     sort: str = "popular", db: Session = Depends(get_db)):
    query = db.query(Astrologer).filter(Astrologer.status == "approved")
    if q:
        like = f"%{q.strip()}%"
        query = query.filter(or_(Astrologer.display_name.ilike(like), Astrologer.bio.ilike(like)))
    if online:
        query = query.filter(Astrologer.is_online.is_(True))
    rows = query.all()
    # JSON list columns: filter in Python so this works the same on SQLite and Postgres.
    if skill:
        rows = [a for a in rows if skill.lower() in [s.lower() for s in a.skills]]
    if topic:
        rows = [a for a in rows if topic.lower() in [t.lower() for t in (a.topics or [])]]
    if language:
        rows = [a for a in rows if language.lower() in [s.lower() for s in a.languages]]
    keys = {
        "popular": lambda a: (-a.is_online, -a.total_minutes, -a.rating_avg),
        "rating": lambda a: (-a.is_online, -a.rating_avg, -a.rating_count),
        "price_low": lambda a: (-a.is_online, a.chat_rate_paise),
        "price_high": lambda a: (-a.is_online, -a.chat_rate_paise),
        "experience": lambda a: (-a.is_online, -a.experience_years),
    }
    rows.sort(key=keys.get(sort, keys["popular"]))
    busy = busy_ids(db)
    stats = session_stats(db)
    follows = follower_counts(db)
    from .waitlist import waiting_counts
    waits = waiting_counts(db)
    return [{**astrologer_out(a, busy=a.id in busy), **stats.get(a.id, EMPTY_STATS), "followers": follows.get(a.id, 0),
             "waiting": waits.get(a.id, 0)} for a in rows]


@router.get("/{astrologer_id}")
def get_astrologer(astrologer_id: int, db: Session = Depends(get_db)):
    a = db.get(Astrologer, astrologer_id)
    if not a or a.status != "approved":
        raise HTTPException(404, "Astrologer not found")
    out = {**astrologer_out(a, busy=a.id in busy_ids(db)), **session_stats(db).get(a.id, EMPTY_STATS),
           "followers": follower_counts(db, a.id).get(a.id, 0)}
    from .waitlist import avg_session_minutes, waiting_counts
    out["waiting"] = waiting_counts(db).get(a.id, 0)
    out["avg_session_minutes"] = avg_session_minutes(db, a.id)
    # Social proof for the profile page: sessions completed in the last seven days.
    week_ago = utcnow() - timedelta(days=7)
    out["week_consultations"] = (db.query(func.count(Consultation.id))
                                 .filter(Consultation.astrologer_id == a.id, Consultation.status == "ended",
                                         Consultation.ended_at >= week_ago).scalar() or 0)
    return out


def testimonial_out(t: Testimonial) -> dict:
    return {"id": t.id, "author": t.author, "place": t.place, "text": t.text, "source": t.source, "created_at": iso(t.created_at)}


@router.get("/{astrologer_id}/testimonials")
def testimonials(astrologer_id: int, db: Session = Depends(get_db)):
    """Testimonials from the astrologer's clients outside the app: labelled as such, never counted in ratings."""
    a = db.get(Astrologer, astrologer_id)
    if not a or a.status != "approved":
        raise HTTPException(404, "Astrologer not found")
    rows = db.query(Testimonial).filter_by(astrologer_id=astrologer_id).order_by(Testimonial.created_at.desc(), Testimonial.id.desc()).limit(50)
    return [testimonial_out(t) for t in rows]


@router.get("/{astrologer_id}/reviews")
def reviews(astrologer_id: int, db: Session = Depends(get_db)):
    rows = (db.query(Review, Consultation.kind).join(Consultation, Consultation.id == Review.consultation_id)
            .filter(Review.astrologer_id == astrologer_id)
            .order_by(Review.created_at.desc(), Review.id.desc()).limit(50).all())
    # Every review comes from a finished consultation, so "via chat/call" is always known.
    return [{"id": r.id, "rating": r.rating, "comment": r.comment, "created_at": iso(r.created_at),
             "via": kind, "customer_name": (r.customer.name or "Customer").split(" ")[0]} for r, kind in rows]
