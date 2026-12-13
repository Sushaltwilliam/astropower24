"""Waitlist for busy astrologers.

A customer who finds an astrologer in a session can join their queue instead of retrying. When the astrologer is
free, the customer at the front is offered the next session (push + live update) and has a few minutes to start it;
if they don't, the turn passes to the next person. Direct requests can't jump the queue. The wait shown is an
estimate from the astrologer's own recent session lengths, and is labelled as one.
"""
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Astrologer, Consultation, FamilyProfile, User, WaitlistEntry, utcnow
from ..notify import push
from ..realtime import hub
from ..schemas import OPEN_STATUSES, iso
from ..security import current_user, require_role
from ..services import audit, free_minutes_for, get_setting

router = APIRouter(tags=["waitlist"])
astrologer_only = require_role("astrologer")
ACTIVE = ("waiting", "offered")


class WaitlistJoin(BaseModel):
    kind: str = Field("chat", pattern="^(chat|call)$")
    profile_id: int | None = None
    topic: str | None = Field(None, max_length=60, pattern=r"^[A-Za-z][A-Za-z &,'-]*$")


def queue(db: Session, astrologer_id: int) -> list[WaitlistEntry]:
    """Everyone still in line, the person whose turn it is first."""
    rows = (db.query(WaitlistEntry).filter(WaitlistEntry.astrologer_id == astrologer_id, WaitlistEntry.status.in_(ACTIVE))
            .order_by(WaitlistEntry.created_at, WaitlistEntry.id).all())
    return sorted(rows, key=lambda e: e.status != "offered")


def waiting_counts(db: Session) -> dict[int, int]:
    rows = (db.query(WaitlistEntry.astrologer_id, func.count(WaitlistEntry.id))
            .filter(WaitlistEntry.status.in_(ACTIVE)).group_by(WaitlistEntry.astrologer_id).all())
    return {aid: n for aid, n in rows}


def is_free(db: Session, a: Astrologer) -> bool:
    return bool(a.is_online) and not db.query(Consultation.id).filter(
        Consultation.astrologer_id == a.id, Consultation.status.in_(OPEN_STATUSES)).first()


def avg_session_minutes(db: Session, astrologer_id: int) -> int:
    """Typical length of this astrologer's recent sessions, for the wait estimate (5 to 30 minutes)."""
    rows = (db.query(Consultation.billed_seconds).filter(Consultation.astrologer_id == astrologer_id, Consultation.status == "ended",
                                                         Consultation.billed_seconds > 60)
            .order_by(Consultation.ended_at.desc()).limit(20).all())
    if not rows:
        return 10
    return max(5, min(30, round(sum(r[0] for r in rows) / len(rows) / 60)))


def entry_out(db: Session, e: WaitlistEntry) -> dict:
    a = db.get(Astrologer, e.astrologer_id)
    line = queue(db, e.astrologer_id)
    ahead = next((i for i, x in enumerate(line) if x.id == e.id), 0)
    busy = not is_free(db, a)
    hold = get_setting(db, "waitlist_hold_seconds")
    return {
        "id": e.id, "status": e.status, "kind": e.kind, "position": ahead + 1, "ahead": ahead, "in_line": len(line),
        "wait_minutes": 0 if e.status == "offered" else (ahead + (1 if busy else 0)) * avg_session_minutes(db, a.id),
        "joined_at": iso(e.created_at), "offered_at": iso(e.offered_at),
        "turn_ends_at": iso(e.offered_at + timedelta(seconds=hold)) if e.offered_at else None,
        "astrologer": {"id": a.id, "display_name": a.display_name, "photo_url": a.photo_url, "is_online": a.is_online,
                       "rate_paise": a.chat_rate_paise if e.kind == "chat" else a.call_rate_paise},
    }


def _notify(e: WaitlistEntry, a: Astrologer) -> None:
    hub.fire(hub.to_user(e.customer_id, {"type": "waitlist", "status": e.status, "astrologer_id": a.id}))
    hub.fire(hub.to_user(a.user_id, {"type": "waitlist", "astrologer_id": a.id}))


def tick(db: Session) -> None:
    """Background step: pass on turns nobody took, and offer the next session to whoever is at the front."""
    now = utcnow()
    hold = timedelta(seconds=get_setting(db, "waitlist_hold_seconds"))
    for e in db.query(WaitlistEntry).filter(WaitlistEntry.status == "offered").all():
        if e.offered_at and now - e.offered_at > hold:
            a = db.get(Astrologer, e.astrologer_id)
            e.status, e.closed_at = "expired", now
            audit(db, None, "waitlist.expired", customer_id=e.customer_id, astrologer_id=a.id)
            push(db, [e.customer_id], "Your turn passed", f"You didn't start in time, so {a.display_name} moved to the next customer. You can join again.", f"/astrologer/{a.id}")
            _notify(e, a)
    offered = {aid for (aid,) in db.query(WaitlistEntry.astrologer_id).filter(WaitlistEntry.status == "offered").all()}
    waiting = {aid for (aid,) in db.query(WaitlistEntry.astrologer_id).filter(WaitlistEntry.status == "waiting").distinct().all()}
    for aid in waiting - offered:
        a = db.get(Astrologer, aid)
        if not a or not is_free(db, a):
            continue
        head = next((x for x in queue(db, aid) if x.status == "waiting"), None)
        if not head:
            continue
        head.status, head.offered_at = "offered", now
        minutes = max(1, round(hold.total_seconds() / 60))
        audit(db, None, "waitlist.offered", customer_id=head.customer_id, astrologer_id=aid)
        push(db, [head.customer_id], f"It's your turn with {a.display_name}",
             f"{a.display_name} is free now. Start your {head.kind} within {minutes} minutes to keep your turn.", f"/astrologer/{aid}", urgent=True)
        for e in queue(db, aid):
            _notify(e, a)
    db.commit()


def gate(db: Session, a: Astrologer, user: User) -> WaitlistEntry | None:
    """Stop a direct request from jumping the queue. Returns the customer's own offered turn, if any."""
    line = queue(db, a.id)
    if not line:
        return None
    mine = next((e for e in line if e.customer_id == user.id), None)
    if mine and mine.status == "offered":
        return mine
    if mine:
        raise HTTPException(409, f"You're number {line.index(mine) + 1} in {a.display_name}'s waitlist. We'll tell you when it's your turn.")
    raise HTTPException(409, f"{len(line)} {'customer is' if len(line) == 1 else 'customers are'} waiting for {a.display_name}. Join the waitlist to keep your place.")


def close_for_customer(db: Session, user_id: int, astrologer_id: int) -> None:
    """A consultation started: the turn with that astrologer is used, any other place in line is given up."""
    now = utcnow()
    for e in db.query(WaitlistEntry).filter(WaitlistEntry.customer_id == user_id, WaitlistEntry.status.in_(ACTIVE)).all():
        e.status, e.closed_at = ("done" if e.astrologer_id == astrologer_id else "left"), now


@router.post("/astrologers/{aid}/waitlist")
def join(aid: int, body: WaitlistJoin, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if user.role != "customer":
        raise HTTPException(403, "Only customers can join a waitlist")
    limit = get_setting(db, "waitlist_max")
    if not limit:
        raise HTTPException(403, "Waitlists are switched off")
    a = db.get(Astrologer, aid)
    if not a or a.status != "approved":
        raise HTTPException(404, "Astrologer not found")
    mine = db.query(WaitlistEntry).filter(WaitlistEntry.customer_id == user.id, WaitlistEntry.status.in_(ACTIVE)).first()
    if mine:
        if mine.astrologer_id == aid:
            return entry_out(db, mine)
        other = db.get(Astrologer, mine.astrologer_id)
        raise HTTPException(409, f"You're already waiting for {other.display_name}. Leave that waitlist first.")
    if not a.is_online:
        raise HTTPException(400, f"{a.display_name} is offline right now. Tap Notify me to hear when they're back.")
    line = queue(db, aid)
    if not line and is_free(db, a):
        raise HTTPException(409, f"{a.display_name} is free now. Start your consultation.")
    if len(line) >= limit:
        raise HTTPException(409, f"{a.display_name}'s waitlist is full. Try another expert or check back soon.")
    if db.query(Consultation.id).filter(Consultation.customer_id == user.id, Consultation.status.in_(OPEN_STATUSES)).first():
        raise HTTPException(409, "You already have a consultation in progress")
    if body.kind == "call":
        from ..telephony import calls_available
        from .safety import age_on
        age = age_on(user.birth_date)
        if age is not None and age < 18:
            raise HTTPException(403, "Calls are only for customers aged 18 or older.")
        if not calls_available():
            raise HTTPException(503, "Voice calls are coming soon. Please join for a chat instead.")
    rate = a.chat_rate_paise if body.kind == "chat" else a.call_rate_paise
    if not free_minutes_for(db, user):
        need = rate * get_setting(db, "min_balance_minutes")
        if user.wallet_paise < need:
            raise HTTPException(402, f"Minimum balance of ₹{need / 100:.0f} is required to join. Please recharge.")
    if body.profile_id is not None:
        p = db.get(FamilyProfile, body.profile_id)
        if not p or p.user_id != user.id:
            raise HTTPException(404, "Family profile not found")
    elif not (user.birth_date and user.name):
        raise HTTPException(400, "Please add your name and birth details before joining")
    e = WaitlistEntry(astrologer_id=aid, customer_id=user.id, kind=body.kind, profile_id=body.profile_id,
                      topic=(body.topic or "").strip() or None)
    db.add(e)
    db.flush()
    audit(db, user, "waitlist.joined", customer_id=user.id, astrologer_id=aid, kind=body.kind, position=len(line) + 1)
    db.commit()
    _notify(e, a)
    return entry_out(db, e)


@router.get("/me/waitlist")
def my_place(user: User = Depends(current_user), db: Session = Depends(get_db)):
    e = db.query(WaitlistEntry).filter(WaitlistEntry.customer_id == user.id, WaitlistEntry.status.in_(ACTIVE)).first()
    return {"entry": entry_out(db, e) if e else None}


@router.delete("/me/waitlist")
def leave(user: User = Depends(current_user), db: Session = Depends(get_db)):
    e = db.query(WaitlistEntry).filter(WaitlistEntry.customer_id == user.id, WaitlistEntry.status.in_(ACTIVE)).first()
    if e:
        e.status, e.closed_at = "left", utcnow()
        audit(db, user, "waitlist.left", customer_id=user.id, astrologer_id=e.astrologer_id)
        db.commit()
        _notify(e, db.get(Astrologer, e.astrologer_id))
    return {"ok": True}


@router.get("/panel/waitlist")
def astrologer_queue(user: User = Depends(astrologer_only), db: Session = Depends(get_db)):
    a = user.astrologer
    if not a:
        raise HTTPException(404, "Astrologer profile not found")
    out = []
    for i, e in enumerate(queue(db, a.id)):
        c = db.get(User, e.customer_id)
        out.append({"id": e.id, "position": i + 1, "status": e.status, "kind": e.kind, "topic": e.topic,
                    "name": (c.name or "Customer") if c else "Customer", "joined_at": iso(e.created_at)})
    return {"waiting": out, "avg_session_minutes": avg_session_minutes(db, a.id)}
