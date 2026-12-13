"""Paid chat / voice consultations, chat messages, reviews and the WebSocket."""
from fastapi import APIRouter, Depends, HTTPException, Request, WebSocket, WebSocketDisconnect
from sqlalchemy.orm import Session
from sqlalchemy import update

from ..db import SessionLocal, get_db
from ..models import Astrologer, Consultation, FamilyProfile, Message, Review, User, utcnow
from ..notify import push, ring, stop_ringing
from ..realtime import hub
from ..schemas import OPEN_STATUSES, ConsultationCreate, MessageIn, RemediesIn, ReviewCreate, consultation_out, iso
from ..security import current_user, limiter, user_from_token
from ..services import (SAFETY_NOTICE, audit, finish_consultation, free_minutes_for, get_setting, redact_contacts,
                        session_seconds, system_message)
from ..telephony import calls_available, provider
from ..config import settings
from .. import jyotish, kundli_numerology, voice

router = APIRouter(prefix="/consultations", tags=["consultations"])

OPEN = OPEN_STATUSES


def msg_out(m: Message) -> dict:
    return {"id": m.id, "sender_id": m.sender_id, "body": m.body, "created_at": iso(m.created_at)}


def load_for(db: Session, cid: int, user: User) -> Consultation:
    c = db.get(Consultation, cid)
    if not c:
        raise HTTPException(404, "Consultation not found")
    is_customer = c.customer_id == user.id
    is_astro = user.astrologer is not None and c.astrologer_id == user.astrologer.id
    if not (is_customer or is_astro or user.role == "admin"):
        raise HTTPException(403, "Not your consultation")
    return c


def broadcast_state(c: Consultation) -> None:
    payload = {"type": "consultation", "consultation": consultation_out(c)}
    hub.fire(hub.to_room(c.id, payload))
    hub.fire(hub.to_user(c.customer_id, payload))
    hub.fire(hub.to_user(c.astrologer.user_id, payload))


@router.post("")
def request_consultation(body: ConsultationCreate, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if user.role != "customer":
        raise HTTPException(403, "Only customers can start consultations")
    # A write lock also serializes simultaneous requests on SQLite demo deployments.
    db.execute(update(User).where(User.id == user.id).values(wallet_paise=User.wallet_paise))
    if body.kind == "call":
        from .safety import age_on
        age = age_on(user.birth_date)
        if age is not None and age < 18:
            audit(db, user, "consultation.call_blocked_minor", user_id=user.id)
            db.commit()
            raise HTTPException(403, "Calls are only for customers aged 18 or older.")
    if body.kind == "call" and not calls_available():
        raise HTTPException(503, "Voice calls are coming soon. Please start a chat instead.")
    if body.kind == 'call' and settings.telephony_provider == 'livekit' and 'internet-voice-v1' not in request.headers.get('x-app-capabilities', '').split(','):
        raise HTTPException(426, 'Update the mobile app or reload the web app to use internet calls.')
    a = db.get(Astrologer, body.astrologer_id)
    if not a or a.status != "approved":
        raise HTTPException(404, "Astrologer not found")
    if not a.is_online:
        raise HTTPException(400, f"{a.display_name} is offline right now")
    if db.query(Consultation).filter(Consultation.astrologer_id == a.id, Consultation.status.in_(("connecting", "active"))).first():
        raise HTTPException(409, f"{a.display_name} is busy in another consultation. Join the waitlist to keep your place.")
    from .waitlist import close_for_customer, gate
    gate(db, a, user)
    if db.query(Consultation).filter(Consultation.customer_id == user.id, Consultation.status.in_(OPEN)).first():
        raise HTTPException(409, "You already have a consultation in progress")
    if body.kind == "call" and settings.telephony_provider == "callerdesk":
        from ..callerdesk import indian_mobile
        if not indian_mobile(user.phone):
            raise HTTPException(400, "Phone calls need an Indian mobile number on your account. Please start a chat instead.")
        if not indian_mobile(a.user.phone if a.user else None):
            raise HTTPException(400, f"{a.display_name} can't take phone calls right now. Please start a chat instead.")
    rate = a.chat_rate_paise if body.kind == "chat" else a.call_rate_paise
    free = free_minutes_for(db, user)
    if not free:
        # The welcome offer starts without a balance; every other session needs a few minutes covered.
        min_minutes = get_setting(db, "min_balance_minutes")
        if user.wallet_paise < rate * min_minutes:
            raise HTTPException(402, f"Minimum balance of ₹{rate * min_minutes / 100:.0f} ({min_minutes} min) is required. Please recharge.")
        if body.spend_limit_paise is not None and body.spend_limit_paise < rate:
            raise HTTPException(400, f"Set a limit of at least ₹{rate / 100:.0f} (one minute)")
    profile = None
    if body.profile_id is not None:
        profile = db.get(FamilyProfile, body.profile_id)
        if not profile or profile.user_id != user.id:
            raise HTTPException(404, "Family profile not found")
    elif not (user.birth_date and user.name):
        raise HTTPException(400, "Please add your name and birth details before starting")
    c = Consultation(customer_id=user.id, astrologer_id=a.id, kind=body.kind, rate_paise=rate,
                     commission_percent=get_setting(db, "commission_percent"), free_minutes=free,
                     spend_limit_paise=body.spend_limit_paise, profile_id=profile.id if profile else None,
                     topic=(body.topic or "").strip() or None)
    db.add(c)
    db.flush()
    close_for_customer(db, user.id, a.id)
    audit(db, user, "consultation.requested", consultation_id=c.id, kind=c.kind, customer_id=user.id,
          astrologer_id=a.id, astrologer_user_id=a.user_id, rate_paise=rate, free_minutes=free)
    db.commit()
    db.refresh(c)
    broadcast_state(c)
    hub.fire(hub.to_user(a.user_id, {"type": "incoming", "consultation": consultation_out(c)}))
    if c.kind == "call":
        ring(db, a.user_id, c.id, user.name or "AstroPower24 customer")
    push(db, [a.user_id], f"New {c.kind} request", f"{user.name or 'A customer'} is waiting. Tap to accept.", "/astro",
         urgent=True, ringing=c.kind == "call")
    return consultation_out(c, user)


@router.get("")
def my_consultations(user: User = Depends(current_user), db: Session = Depends(get_db)):
    q = db.query(Consultation)
    if user.role == "astrologer" and user.astrologer:
        q = q.filter(Consultation.astrologer_id == user.astrologer.id)
    else:
        q = q.filter(Consultation.customer_id == user.id)
    return [consultation_out(c, user) for c in q.order_by(Consultation.created_at.desc(), Consultation.id.desc()).limit(100).all()]


@router.get("/{cid}")
def get_consultation(cid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = load_for(db, cid, user)
    out = consultation_out(c, user)
    if c.status == "active":
        customer = db.get(User, c.customer_id)
        out["max_seconds"] = session_seconds(c, customer)
    out["reviewed"] = db.query(Review).filter_by(consultation_id=c.id).first() is not None
    return out


@router.get("/{cid}/chart")
def consultation_chart(cid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """D-1 and D-9 charts, planet details and dasha of the person the consultation is about.

    Only the astrologer of this consultation may read it, and only while the request is open or the session is live.
    Customers and admins never receive it.
    """
    c = load_for(db, cid, user)
    if user.role != "astrologer" or not user.astrologer or c.astrologer_id != user.astrologer.id:
        raise HTTPException(403, "Birth charts are shown to the astrologer only")
    if c.status not in OPEN_STATUSES:
        raise HTTPException(403, "Birth charts are shown only during the consultation")
    who = c.profile or c.customer
    if not who.birth_date:
        raise HTTPException(404, "The customer has not added a date of birth")
    limiter.check(f"chart:{user.id}", 120, 3600)
    out = jyotish.chart(who.birth_date, who.birth_time, who.birth_place)
    out["name"] = who.name or "Customer"
    out["numerology"] = kundli_numerology.numerology(who.birth_date, who.name)
    out["gender"] = who.gender
    return out


@router.post("/{cid}/accept")
def accept(cid: int, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = load_for(db, cid, user)
    if not user.astrologer or c.astrologer_id != user.astrologer.id:
        raise HTTPException(403, "Only the astrologer can accept")
    if c.kind == 'call' and settings.telephony_provider == 'livekit' and 'internet-voice-v1' not in request.headers.get('x-app-capabilities', '').split(','):
        raise HTTPException(426, 'Update the mobile app or reload the web app to accept internet calls.')
    if c.status != "requested":
        raise HTTPException(409, f"Request is already {c.status}")
    db.execute(update(Astrologer).where(Astrologer.id == user.astrologer.id).values(is_online=Astrologer.is_online))
    db.refresh(user.astrologer, with_for_update=True)
    db.refresh(c, with_for_update=True)
    if c.status != "requested" or db.query(Consultation).filter(Consultation.astrologer_id == c.astrologer_id,
            Consultation.id != c.id, Consultation.status.in_(("connecting", "active"))).first():
        raise HTTPException(409, "Another consultation is already in progress")
    customer = db.get(User, c.customer_id)
    if not c.free_minutes and customer.wallet_paise < c.rate_paise:
        c.status, c.end_reason, c.ended_at = "cancelled", "customer balance too low", utcnow()
        audit(db, user, "consultation.cancelled", consultation_id=c.id, kind=c.kind, customer_id=c.customer_id,
              astrologer_id=c.astrologer_id, reason=c.end_reason)
        db.commit()
        broadcast_state(c)
        raise HTTPException(402, "Customer no longer has enough balance")
    if c.kind == "call" and settings.telephony_provider == "callerdesk":
        from ..callerdesk import CallerDeskError, PREFIX, agent_problem, start_call, sync_member
        try:
            try:
                c.call_ref = PREFIX + start_call(user.phone or "", customer.phone or "")
            except CallerDeskError as first:
                # CallerDesk only rings its agents: set this astrologer up as one, then try once more.
                if not agent_problem(str(first)) or sync_member(db, user.astrologer) != "active":
                    raise
                c.call_ref = PREFIX + start_call(user.phone or "", customer.phone or "")
        except CallerDeskError as e:
            c.status, c.end_reason, c.ended_at = "cancelled", "call could not be placed", utcnow()
            system_message(db, c, "The call could not be placed. Nothing was charged. Please try again or start a chat.")
            audit(db, user, "consultation.call_failed", consultation_id=c.id, provider="callerdesk", error=str(e)[:200])
            db.commit()
            broadcast_state(c)
            raise HTTPException(502, "The call could not be placed. Please try again in a moment.")
        c.status, c.voice_connect_started_at = "connecting", utcnow()
        minutes = session_seconds(c, customer) // 60
        system_message(db, c, f"Calling from {settings.callerdesk_deskphone}: the astrologer's phone rings first, then yours. "
                              f"Billing starts only when you are both connected. This call can last up to {minutes} min.")
    elif c.kind == "call" and settings.telephony_provider == "livekit":
        if not voice.configured():
            raise HTTPException(503, "Voice service is not available")
        c.call_ref = voice.create_room(c.id)
        c.status, c.voice_connect_started_at = "connecting", utcnow()
        system_message(db, c, "Join the internet call. Billing starts only when both microphones are connected.")
    else:
        c.status, c.started_at = "active", utcnow()
    if c.kind == "call" and c.status == "active":
        c.call_ref = provider().start_call(customer.phone or "", user.phone or "",
                                           session_seconds(c, customer))
    if c.status == "connecting":
        pass
    elif c.free_minutes:
        system_message(db, c, f"{c.astrologer.display_name} has joined. Your first {c.free_minutes} minutes are free, "
                              f"then ₹{c.rate_paise / 100:.0f}/min.")
    else:
        system_message(db, c, f"{c.astrologer.display_name} has joined. Billing has started at ₹{c.rate_paise / 100:.0f}/min.")
    audit(db, user, "consultation.accepted", consultation_id=c.id, kind=c.kind, customer_id=c.customer_id,
          astrologer_id=c.astrologer_id, connecting=c.status == "connecting",
          waited_seconds=int((utcnow() - c.requested_at).total_seconds()))
    db.commit()
    broadcast_state(c)
    push(db, [c.customer_id], f"{c.astrologer.display_name} accepted", "Tap to join your consultation.", f"/consult/{c.id}", urgent=True)
    return consultation_out(c, user)


@router.post("/{cid}/voice-token")
def voice_token(cid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = load_for(db, cid, user)
    if user.id not in (c.customer_id, c.astrologer.user_id):
        raise HTTPException(403, "Only the two participants can join the call")
    if c.kind != "call" or c.status not in ("connecting", "active") or not (c.call_ref or '').startswith('ap24-'):
        raise HTTPException(409, "This call is not available to join")
    if not voice.configured():
        raise HTTPException(503, "Voice service is not available")
    limiter.check(f"voice-token:{user.id}", 12, 60)
    return voice.participant_token(c, user)


@router.get("/{cid}/recording")
def recording(cid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The phone-call recording, for the astrologer on the call and admins (complaints, SOS). Every view is logged."""
    c = load_for(db, cid, user)
    if not (user.role == "admin" or (user.astrologer and user.astrologer.status == "approved" and c.astrologer_id == user.astrologer.id)):
        raise HTTPException(403, "Recordings are available to the astrologer and AstroPower24 only")
    if not c.recording_url:
        raise HTTPException(404, "No recording for this consultation")
    audit(db, user, "recording.viewed", consultation_id=c.id)
    db.commit()
    return {"url": c.recording_url}


@router.post("/{cid}/reject")
def reject(cid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = load_for(db, cid, user)
    if not user.astrologer or c.astrologer_id != user.astrologer.id or c.status != "requested":
        raise HTTPException(409, "Cannot reject this request")
    c.status, c.end_reason, c.ended_at = "rejected", "astrologer declined", utcnow()
    audit(db, user, "consultation.rejected", consultation_id=c.id, kind=c.kind, customer_id=c.customer_id, astrologer_id=c.astrologer_id)
    db.commit()
    broadcast_state(c)
    push(db, [c.customer_id], f"{c.astrologer.display_name} is unavailable", "Nothing was charged. Try another expert.", "/astrologers")
    return consultation_out(c, user)


@router.post("/{cid}/cancel")
def cancel(cid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = load_for(db, cid, user)
    if c.customer_id != user.id or c.status != "requested":
        raise HTTPException(409, "Cannot cancel this request")
    c.status, c.end_reason, c.ended_at = "cancelled", "customer cancelled", utcnow()
    audit(db, user, "consultation.cancelled", consultation_id=c.id, kind=c.kind, customer_id=c.customer_id,
          astrologer_id=c.astrologer_id, reason=c.end_reason)
    db.commit()
    broadcast_state(c)
    if c.kind == "call":
        stop_ringing(db, c.astrologer.user_id, c.id)
    return consultation_out(c, user)


@router.post("/{cid}/end")
def end(cid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = load_for(db, cid, user)
    if c.status not in ("connecting", "active"):
        raise HTTPException(409, "Consultation is not active")
    who = "customer" if c.customer_id == user.id else "astrologer" if user.role == "astrologer" else "admin"
    if (c.call_ref or "").startswith("cd-"):
        # CallerDesk can't hang up for us: the people on the call hang up their phones, and billing waits for the
        # call report. An admin can close a stuck call; it is then not charged.
        if who != "admin":
            raise HTTPException(409, "Hang up on your phone to end the call. You're billed only for the actual talk time.")
        finish_consultation(db, c, "closed by admin", actor=user, seconds=0)
        db.commit()
        broadcast_state(c)
        return consultation_out(c, user)
    if c.kind == "call" and c.call_ref and not c.call_ref.startswith('ap24-'):
        provider().hangup(c.call_ref)
    finish_consultation(db, c, f"ended by {who}", actor=user)
    db.commit()
    broadcast_state(c)
    return consultation_out(c, user)


@router.get("/{cid}/messages")
def messages(cid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = load_for(db, cid, user)
    return [msg_out(m) for m in db.query(Message).filter_by(consultation_id=c.id).order_by(Message.id).all()]


def save_message(db: Session, c: Consultation, user: User, body: str) -> tuple[Message, Message | None]:
    """Store a chat message. Returns (message, safety notice posted the first time something was hidden)."""
    body = body.strip()[:4000]
    if not body:
        raise HTTPException(400, "Empty message")
    if c.status != "active":
        raise HTTPException(409, "Chat is not active")
    limiter.check(f"msg:{user.id}", 30, 60)  # a person types far slower; this stops flooding and scripts
    body, hidden = redact_contacts(body)
    m = Message(consultation_id=c.id, sender_id=user.id, body=body)
    db.add(m)
    notice = None
    if hidden and not db.query(Message).filter_by(consultation_id=c.id, sender_id=None, body=SAFETY_NOTICE).first():
        notice = system_message(db, c, SAFETY_NOTICE)
    db.commit()
    return m, notice


@router.post("/{cid}/messages")
def post_message(cid: int, body: MessageIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = load_for(db, cid, user)
    m, notice = save_message(db, c, user, body.body)
    for x in (m, notice):
        if x:
            hub.fire(hub.to_room(c.id, {"type": "message", "message": msg_out(x)}))
    return msg_out(m)


@router.post("/{cid}/remedies")
def save_remedies(cid: int, body: RemediesIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The astrologer's written remedies and notes, kept for the customer under My remedies."""
    c = load_for(db, cid, user)
    if not user.astrologer or c.astrologer_id != user.astrologer.id:
        raise HTTPException(403, "Only the astrologer can add remedies")
    if c.status not in ("active", "ended") or (c.ended_at and (utcnow() - c.ended_at).total_seconds() > 48 * 3600):
        raise HTTPException(409, "Remedies can be added during the consultation or within 48 hours after it")
    c.remedies = redact_contacts(body.text.strip())[0]
    db.commit()
    push(db, [c.customer_id], f"Remedies from {c.astrologer.display_name}", "Saved in My remedies.", "/remedies")
    return consultation_out(c, user)


@router.post("/{cid}/review")
def review(cid: int, body: ReviewCreate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = load_for(db, cid, user)
    if c.customer_id != user.id or c.status != "ended":
        raise HTTPException(400, "You can review only after your consultation ends")
    if db.query(Review).filter_by(consultation_id=c.id).first():
        raise HTTPException(409, "Already reviewed")
    db.add(Review(consultation_id=c.id, astrologer_id=c.astrologer_id, customer_id=user.id,
                  rating=body.rating, comment=body.comment.strip()[:1000]))
    a = c.astrologer
    a.rating_avg = (a.rating_avg * a.rating_count + body.rating) / (a.rating_count + 1)
    a.rating_count += 1
    audit(db, user, "consultation.review", consultation_id=c.id, customer_id=user.id, astrologer_id=a.id, rating=body.rating)
    db.commit()
    return {"ok": True}


@router.websocket("/{cid}/ws")
async def consultation_ws(websocket: WebSocket, cid: int, token: str = ""):
    """Live room for one consultation: messages, typing, state changes."""
    db = SessionLocal()
    try:
        user = user_from_token(token, db)
        if not user:
            await websocket.close(code=4401)
            return
        try:
            c = load_for(db, cid, user)
        except HTTPException:
            await websocket.close(code=4403)
            return
        await websocket.accept()
        hub.rooms[cid].add(websocket)
        try:
            while True:
                data = await websocket.receive_json()
                db.expire_all()
                if not user_from_token(token, db):  # blocked, signed out everywhere, or deleted since connecting
                    await websocket.close(code=4401)
                    return
                if data.get("type") == "message":
                    db.refresh(c)
                    try:
                        m, notice = save_message(db, c, user, str(data.get("body", "")))
                    except HTTPException as e:
                        await websocket.send_json({"type": "error", "detail": e.detail})
                        continue
                    for x in (m, notice):
                        if x:
                            await hub.to_room(cid, {"type": "message", "message": msg_out(x)})
                elif data.get("type") == "typing":
                    try:
                        limiter.check(f"typing:{user.id}", 60, 60)
                    except HTTPException:
                        continue  # typing pings are cosmetic; drop the excess quietly
                    await hub.to_room(cid, {"type": "typing", "user_id": user.id})
        except WebSocketDisconnect:
            pass
        finally:
            hub.rooms[cid].discard(websocket)
    finally:
        db.close()


inbox_router = APIRouter(tags=["realtime"])


@inbox_router.websocket("/ws")
async def inbox_ws(websocket: WebSocket, token: str = ""):
    """Per-user channel: incoming requests for astrologers, state changes for customers."""
    db = SessionLocal()
    try:
        user = user_from_token(token, db)
    finally:
        db.close()
    if not user:
        await websocket.close(code=4401)
        return
    await websocket.accept()
    hub.inboxes[user.id].add(websocket)
    try:
        while True:
            await websocket.receive_text()  # keepalive pings: each one re-checks that the sign-in is still valid
            check = SessionLocal()
            try:
                still_valid = user_from_token(token, check) is not None
            finally:
                check.close()
            if not still_valid:
                await websocket.close(code=4401)
                return
    except WebSocketDisconnect:
        pass
    finally:
        hub.inboxes[user.id].discard(websocket)
