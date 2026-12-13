"""Private LiveKit rooms for paid, two-person internet voice consultations."""
import logging
import secrets
import threading
from datetime import timedelta

import httpx
from fastapi import HTTPException
from livekit import api
from sqlalchemy import update

from .config import settings

log = logging.getLogger(__name__)
_reconcile_lock = threading.Lock()


def configured():
    return bool(settings.livekit_url.startswith('wss://') and settings.livekit_api_key and settings.livekit_api_secret)


def _rpc(method, data, room=''):
    token = (api.AccessToken(settings.livekit_api_key, settings.livekit_api_secret)
             .with_grants(api.VideoGrants(room_create=True, room_list=True, room_admin=True, room=room))
             .with_ttl(timedelta(minutes=1)).to_jwt())
    try:
        response = httpx.post(settings.livekit_internal_url.rstrip('/') + '/twirp/livekit.RoomService/' + method,
            headers={'Authorization': 'Bearer ' + token}, json=data, timeout=5)
        if response.status_code == 404 and method in ('DeleteRoom', 'ListParticipants'):
            return {}
        response.raise_for_status()
        return response.json()
    except (httpx.HTTPError, ValueError):
        log.warning('Voice service request failed: %s', method)
        raise HTTPException(503, 'Voice service is temporarily unavailable. Please try again.')


def create_room(cid):
    name = f'ap24-{cid}-{secrets.token_hex(8)}'
    _rpc('CreateRoom', {'name': name, 'empty_timeout': 75, 'departure_timeout': 15, 'max_participants': 2}, name)
    return name


def close_room(name):
    if name:
        _rpc('DeleteRoom', {'room': name}, name)


def participants(name):
    return _rpc('ListParticipants', {'room': name}, name).get('participants', [])


def participant_token(c, user):
    identity = f'user-{user.id}'
    token = (api.AccessToken(settings.livekit_api_key, settings.livekit_api_secret)
             .with_identity(identity).with_name(user.name or user.role)
             .with_ttl(timedelta(minutes=2))
             .with_grants(api.VideoGrants(room_join=True, room=c.call_ref, can_publish=True,
                 can_subscribe=True, can_publish_sources=['microphone'], can_publish_data=False,
                 can_update_own_metadata=False)).to_jwt())
    return {'url': settings.livekit_url, 'token': token}


def reconcile(db, c):
    """Start billing only after both authenticated users have connected audio tracks."""
    from .models import utcnow
    from .services import audit, finish_consultation, system_message
    if c.kind != 'call' or not (c.call_ref or '').startswith('ap24-') or c.status not in ('connecting', 'active'):
        return False
    members = participants(c.call_ref)
    expected = {f'user-{c.customer_id}', f'user-{c.astrologer.user_id}'}
    connected = {p['identity'] for p in members if p.get('state') in ('ACTIVE', 2)}
    if c.status == 'connecting':
        microphones = {p['identity'] for p in members if any(t.get('source') in ('MICROPHONE', 2) for t in p.get('tracks', []))}
        if expected <= connected and expected <= microphones:
            started = db.execute(update(type(c)).where(type(c).id == c.id, type(c).status == 'connecting')
                .values(status='active', started_at=utcnow()).execution_options(synchronize_session=False)).rowcount
            db.refresh(c)
            if not started:
                return False
            system_message(db, c, 'Both participants connected. Voice consultation billing has started.')
            audit(db, None, "consultation.started", consultation_id=c.id, kind=c.kind, customer_id=c.customer_id,
                  astrologer_id=c.astrologer_id, connect_seconds=int((c.started_at - (c.voice_connect_started_at or c.requested_at)).total_seconds()))
            return True
    elif not expected <= connected:
        finish_consultation(db, c, 'voice disconnected')
        return True
    return False


def reconcile_calls():
    # A burst of provider events and the polling fallback may arrive together.
    if not _reconcile_lock.acquire(blocking=False):
        return []
    try:
        return _reconcile_calls()
    finally:
        _reconcile_lock.release()


def _reconcile_calls():
    """Polling also recovers a missed webhook. Run off the main event loop."""
    from .db import SessionLocal
    from .models import Consultation
    from .schemas import consultation_out
    changed = []
    if settings.telephony_provider != 'livekit' or not configured():
        return changed
    with SessionLocal() as db:
        for c in db.query(Consultation).filter(Consultation.kind == 'call', Consultation.call_ref.like('ap24-%'),
                Consultation.status.in_(['ended', 'cancelled']), Consultation.voice_room_closed.is_(False)).all():
            try:
                close_room(c.call_ref)
                c.voice_room_closed = True
                db.commit()
            except HTTPException:
                db.rollback()
        calls = db.query(Consultation).filter(Consultation.kind == 'call', Consultation.status.in_(['connecting', 'active'])).all()
        for c in calls:
            try:
                if reconcile(db, c):
                    db.commit()
                    changed.append((c.id, c.customer_id, c.astrologer.user_id, consultation_out(c)))
            except HTTPException:
                # Do not keep billing if the voice service cannot confirm the call.
                from .services import finish_consultation
                if c.status == 'active':
                    finish_consultation(db, c, 'voice service unavailable')
                    db.commit()
                    changed.append((c.id, c.customer_id, c.astrologer.user_id, consultation_out(c)))
    return changed
