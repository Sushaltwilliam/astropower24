"""CallerDesk webhook: live-call and call-report events for phone consultations.

Set the webhook URL in CallerDesk (Dashboard > API & Integration > Webhooks) to
    https://<your-domain>/api/telephony/callerdesk/<CALLERDESK_WEBHOOK_TOKEN>
and pick the "Call Report" and "Live Call" events. CallerDesk webhooks carry no signature, so the long secret in the
URL (and, optionally, CALLERDESK_ALLOWED_IPS) is what proves a request came from CallerDesk.
"""
import json

from fastapi import APIRouter, Depends, Request
from fastapi.responses import PlainTextResponse
from sqlalchemy.orm import Session

from .. import callerdesk
from ..db import get_db
from ..realtime import hub
from ..schemas import consultation_out
from ..security import client_ip, limiter

router = APIRouter(prefix="/telephony", tags=["telephony"])


async def _payload(request: Request) -> dict:
    data: dict = dict(request.query_params)
    if request.method == "POST":
        raw = await request.body()
        if raw:
            ctype = request.headers.get("content-type", "")
            if "json" in ctype or raw.strip().startswith(b"{"):
                try:
                    body = json.loads(raw)
                    if isinstance(body, dict):
                        data.update(body)
                except ValueError:
                    pass
            else:
                form = await request.form()
                data.update({k: v for k, v in form.items() if isinstance(v, str)})
    return data


@router.api_route("/callerdesk/{token}", methods=["GET", "POST"], response_class=PlainTextResponse)
async def callerdesk_event(token: str, request: Request, db: Session = Depends(get_db)):
    ip = client_ip(request)
    limiter.check(f"callerdesk-hook:{ip}", 600, 60)
    callerdesk.check_webhook(token, ip)
    data = await _payload(request)
    c = callerdesk.handle_event(db, data)
    db.commit()
    if c:
        payload = {"type": "consultation", "consultation": consultation_out(c)}
        await hub.to_room(c.id, payload)
        await hub.to_user(c.customer_id, payload)
        await hub.to_user(c.astrologer.user_id, payload)
    return "success"
