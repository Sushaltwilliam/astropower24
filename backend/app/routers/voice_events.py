"""Authenticated media-server events; clients cannot assert that billing should start."""
import asyncio

from fastapi import APIRouter, HTTPException, Request
from livekit import api

from .. import voice
from ..config import settings
from ..realtime import hub

router = APIRouter(prefix='/voice', tags=['voice'])


async def publish_changes(changes):
    for cid, customer, astrologer, data in changes:
        payload = {'type': 'consultation', 'consultation': data}
        await hub.to_room(cid, payload)
        await hub.to_user(customer, payload)
        await hub.to_user(astrologer, payload)


@router.post('/webhook')
async def webhook(request: Request):
    if not voice.configured():
        raise HTTPException(503, 'Voice is not configured')
    raw = await request.body()
    try:
        api.WebhookReceiver(api.TokenVerifier(settings.livekit_api_key, settings.livekit_api_secret)).receive(
            raw.decode('utf-8'), request.headers.get('authorization', ''))
    except Exception:
        raise HTTPException(401, 'Invalid voice event signature')
    # Reconcile actual current membership, not the event's potentially stale payload.
    # Polling is the fallback when delivery is delayed or lost.
    await publish_changes(await asyncio.to_thread(voice.reconcile_calls))
    return {'ok': True}
