"""Masked phone calls through CallerDesk (https://api.callerdesk.io).

How a call works:
1. The astrologer accepts. We ask CallerDesk's click-to-call API to ring the astrologer first and then the customer.
   Both phones show the AstroPower24 virtual number (the "deskphone"); neither side sees the other's number.
2. The consultation waits in "connecting" (nothing billed) until the call is live: a CallerDesk live-call event or
   the live-call API says it was picked up.
3. When the call ends, CallerDesk's call-report webhook gives the talk time and the recording. Billing uses that
   talk time, never our own clock, so dropped or unanswered calls cost nothing.

What CallerDesk does not offer (per its public API): hanging up a call or capping its length from our side. So the
session limit (wallet or the customer's own limit) is announced to both people, both are warned when it is
reached, and talk beyond it is not charged. The billing loop polls CallerDesk too, so a missed webhook is recovered.
"""
import hmac
import logging
import threading
import time
from datetime import datetime, timedelta

import httpx
from fastapi import HTTPException
from sqlalchemy.orm import Session

from .config import settings
from .models import Astrologer, Consultation, User, utcnow

log = logging.getLogger("astropower24.callerdesk")
PREFIX = "cd-"
IST = timedelta(hours=5, minutes=30)
ANSWERED = {"ANSWER", "ANSWERED"}
LIVE = {"PICKED", "ANSWER", "ANSWERED", "CONNECTED", "INPROGRESS", "IN-PROGRESS", "BRIDGED"}
REPORT_WAIT = timedelta(hours=3)  # a call with no report after this long is closed without charge


class CallerDeskError(Exception):
    pass


def configured() -> bool:
    return bool(settings.callerdesk_authcode and settings.callerdesk_deskphone and settings.callerdesk_webhook_token)


def indian_mobile(phone: str | None) -> str | None:
    """CallerDesk dials 10-digit Indian numbers. Returns None for anything else."""
    digits = "".join(ch for ch in (phone or "") if ch.isdigit())
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    elif len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    return digits if len(digits) == 10 and digits[0] in "6789" else None


def test_number_ok(number: str | None) -> bool:
    """CALLERDESK_ONLY_NUMBERS (for testing) limits who is dialled or added as an agent. Empty = everyone."""
    raw = settings.callerdesk_only_numbers.strip()
    if not raw:
        return True
    only = {indian_mobile(n) for n in raw.split(",") if indian_mobile(n)}
    return indian_mobile(number) in only  # set but unreadable (typo) = nobody, never everybody


def _get(path: str, params: dict, timeout: float = 15) -> dict:
    try:
        r = httpx.get(settings.callerdesk_base_url.rstrip("/") + "/" + path, params={**params, "authcode": settings.callerdesk_authcode},
                      timeout=timeout)
        return r.json()
    except (httpx.HTTPError, ValueError) as e:
        raise CallerDeskError(f"CallerDesk could not be reached ({type(e).__name__})") from e


def _post(path: str, data: dict, timeout: float = 15) -> dict:
    try:
        r = httpx.post(settings.callerdesk_base_url.rstrip("/") + "/" + path, data={**data, "authcode": settings.callerdesk_authcode},
                       timeout=timeout)
        return r.json()
    except (httpx.HTTPError, ValueError) as e:
        raise CallerDeskError(f"CallerDesk could not be reached ({type(e).__name__})") from e


def start_call(astrologer_phone: str, customer_phone: str) -> str:
    """Ring the astrologer, then bridge the customer. Returns CallerDesk's campaign id for this call."""
    a, b = indian_mobile(astrologer_phone), indian_mobile(customer_phone)
    if not a or not b:
        raise CallerDeskError("Phone calls need Indian mobile numbers on both accounts")
    if not (test_number_ok(a) and test_number_ok(b)):
        raise CallerDeskError("Phone calls are in testing and only ring approved test numbers")
    data = _get("click_to_call_v2", {"calling_party_a": a, "calling_party_b": b,
                                     "deskphone": settings.callerdesk_deskphone, "call_from_did": 1})
    if str(data.get("type", "")).lower() != "success" or not data.get("campid"):
        raise CallerDeskError(str(data.get("message") or "CallerDesk refused the call"))
    return str(data["campid"])


def live_calls() -> list[dict]:
    data = _get("live_call_v2", {}, timeout=10)
    return data.get("live_calls") or []


def call_reports(day: str) -> list[dict]:
    data = _post("call_list_v2", {"start_date": day, "end_date": day, "per_page": 50}, timeout=15)
    return data.get("result") or []


# ---- agents: every approved astrologer is an active CallerDesk member in the call group --------------------
# CallerDesk only rings "agents" (members). Calls to anyone else fail with "Agent on break/Inactive".

def _ok(data: dict) -> bool:
    return str(data.get("type", "")).lower() == "success"


def _member_by_number(number: str) -> dict | None:
    data = _post("getmemberlist_V2", {})
    for m in data.get("getmember") or []:
        if indian_mobile(str(m.get("member_num"))) == number:
            return m
    return None


def _group() -> tuple[str, str]:
    data = _post("getgrouplist_v2", {})
    groups = data.get("grouplist") or []
    if settings.callerdesk_group_id:
        groups = [g for g in groups if str(g.get("group_id")) == settings.callerdesk_group_id]
    if not groups:
        raise CallerDeskError("No CallerDesk call group found")
    return str(groups[0]["group_id"]), str(groups[0].get("group_name") or "")


def _in_group(group_id: str, member_id: str, number: str) -> bool:
    """Group members come back (group_user_live / group_user_nonlive) with their number and a group_member_id,
    not the member id, so match on either."""
    data = _post("getgroupbyid_v2", {"group_id": group_id})
    for key in ("group_user_live", "group_user_nonlive"):
        for m in data.get(key) or []:
            if isinstance(m, dict) and (str(m.get("member_id", "")) == member_id or indian_mobile(str(m.get("member_num"))) == number):
                return True
    return False


def _member_name(a: Astrologer) -> str:
    name = "".join(ch for ch in a.display_name if ch.isalnum() or ch in " .-")[:40].strip()
    return name or f"Astrologer {a.id}"


def _switch_off(member_id: str) -> dict | None:
    """Deactivate one CallerDesk member by id (e.g. the astrologer's old number). Returns the member, or None if gone."""
    m = next((x for x in _post("getmemberlist_V2", {}).get("getmember") or [] if str(x.get("member_id")) == member_id), None)
    if m and str(m.get("status")) == "1":
        num = indian_mobile(m.get("member_num")) or m.get("member_num")
        data = _post("updatemember_v2", {"member_id": m["member_id"], "member_num": num, "status": 2})
        if not _ok(data):
            raise CallerDeskError(str(data.get("message") or "CallerDesk did not deactivate the member"))
    return m


def sync_member(db: Session, a: Astrologer) -> str:
    """Make CallerDesk match the astrologer: approved = active member in the call group, otherwise inactive.
    Safe to repeat. Saves the result on the astrologer (callerdesk_state) and returns it; never raises."""
    if settings.telephony_provider != "callerdesk" or not configured():
        return a.callerdesk_state
    user = db.get(User, a.user_id)
    number = indian_mobile(user.phone if user else None)
    want = a.status == "approved"
    try:
        if not number and not want and a.callerdesk_member_id:
            # the account's phone is gone (deleted): find the agent by id and switch it off
            m = _switch_off(a.callerdesk_member_id)
            state = "inactive" if m else ""
        elif not number:
            state = "error: no Indian mobile number on the account"
        elif not test_number_ok(number):
            state = "skipped: not an approved test number"
        else:
            m = _member_by_number(number)
            if want:
                if not m:
                    data = _post("addmember_v2", {"member_name": _member_name(a), "member_num": number, "access": 2, "active": 1})
                    if not _ok(data):
                        raise CallerDeskError(str(data.get("message") or "CallerDesk refused the new member"))
                    m = (data.get("getmember") or [{}])[0] or _member_by_number(number) or {}
                elif str(m.get("status")) != "1":
                    data = _post("updatemember_v2", {"member_id": m["member_id"], "member_num": number, "status": 1})
                    if not _ok(data):
                        raise CallerDeskError(str(data.get("message") or "CallerDesk did not reactivate the member"))
                member_id = str(m.get("member_id") or "")
                if not member_id:
                    raise CallerDeskError("CallerDesk did not return a member id")
                if a.callerdesk_member_id and a.callerdesk_member_id != member_id:
                    # the astrologer changed phone: the agent on the old number must stop ringing
                    _switch_off(a.callerdesk_member_id)
                a.callerdesk_member_id = member_id
                group_id, group_name = _group()
                if not _in_group(group_id, member_id, number):
                    data = _post("updategroup_v2", {"group_id": group_id, "member_id": member_id, "group_name": group_name})
                    if not _ok(data):
                        raise CallerDeskError(str(data.get("message") or "CallerDesk did not add the member to the call group"))
                state = "active"
            else:
                if m and str(m.get("status")) == "1":
                    data = _post("updatemember_v2", {"member_id": m["member_id"], "member_num": number, "status": 2})
                    if not _ok(data):
                        raise CallerDeskError(str(data.get("message") or "CallerDesk did not deactivate the member"))
                if m:
                    a.callerdesk_member_id = str(m.get("member_id") or a.callerdesk_member_id)
                state = "inactive" if m else ""
    except CallerDeskError as e:
        state = f"error: {e}"[:200]
    except (KeyError, TypeError, ValueError) as e:
        state = f"error: unexpected CallerDesk reply ({type(e).__name__})"
    if state != a.callerdesk_state:
        from .services import audit
        audit(db, None, "astrologer.callerdesk_sync", astrologer_id=a.id, state=state, member_id=a.callerdesk_member_id)
    a.callerdesk_state = state
    return state


def sync_member_later(astrologer_id: int) -> None:
    """For BackgroundTasks: runs after the admin's response, with its own database session."""
    from .db import SessionLocal
    db = SessionLocal()
    try:
        a = db.get(Astrologer, astrologer_id)
        if a:
            sync_member(db, a)
            db.commit()
    except Exception:  # noqa: BLE001 - a background sync must never crash the worker; the admin page offers Retry
        log.exception("CallerDesk member sync failed for astrologer %s", astrologer_id)
        db.rollback()
    finally:
        db.close()


def agent_problem(message: str) -> bool:
    low = message.lower()
    return "agent" in low or "inactive" in low or "member" in low


# ---- events -------------------------------------------------------------------------------------------

def _pick(data: dict, *keys: str) -> str:
    low = {str(k).lower(): v for k, v in data.items()}
    for k in keys:
        v = low.get(k.lower())
        if v not in (None, ""):
            return str(v).strip()
    return ""


def _time(value: str) -> datetime | None:
    """CallerDesk sends India time as 'yyyy-mm-dd hh:mm:ss'; we store UTC."""
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S"):
        try:
            return datetime.strptime(value[:19], fmt) - IST
        except ValueError:
            continue
    return None


def _same(a: str, b: str | None) -> bool:
    return bool(a) and bool(b) and indian_mobile(a) is not None and indian_mobile(a) == indian_mobile(b)


def find_consultation(db: Session, data: dict) -> Consultation | None:
    campid = _pick(data, "campid", "camp_id")
    if campid:
        c = db.query(Consultation).filter(Consultation.call_ref == PREFIX + campid).first()
        if c:
            return c
    started = _time(_pick(data, "StartTime", "startdatetime"))
    # Fallback (the live-call and call-list APIs carry numbers, not the campaign id): match an open phone call by both numbers.
    numbers = [_pick(data, "SourceNumber", "msisdn", "caller_num"), _pick(data, "DialWhomNumber", "member_num", "receiver_num"),
               _pick(data, "DestinationNumber")]
    since = utcnow() - REPORT_WAIT
    for c in (db.query(Consultation).filter(Consultation.call_ref.like(PREFIX + "%"), Consultation.status.in_(("connecting", "active")),
                                            Consultation.requested_at >= since).order_by(Consultation.id.desc()).all()):
        cust, astro = db.get(User, c.customer_id), db.get(User, db.get(Astrologer, c.astrologer_id).user_id)
        if started and started < c.requested_at - timedelta(minutes=1):
            continue  # this row is an earlier call between the same two people
        if any(_same(n, cust.phone) for n in numbers) and any(_same(n, astro.phone) for n in numbers):
            return c
    return None


def is_report(data: dict) -> bool:
    kind = _pick(data, "type").lower()
    return kind in ("call_report", "app_call_report") or bool(_pick(data, "EndTime", "enddatetime"))


def handle_event(db: Session, data: dict) -> Consultation | None:
    """Apply one CallerDesk event (webhook, or a row from the polling APIs). Safe to replay."""
    from .services import audit, finish_consultation, system_message
    c = find_consultation(db, data)
    if not c:
        audit(db, None, "telephony.unmatched_event", campid=_pick(data, "campid"), status=_pick(data, "Status", "callstatus", "callresult"))
        return None
    status = _pick(data, "Status", "callstatus", "callresult").upper().replace(" ", "")
    if not is_report(data):
        if c.status == "connecting" and status in LIVE:
            c.status, c.started_at = "active", utcnow()
            system_message(db, c, f"Call connected. Billing has started at ₹{c.rate_paise / 100:.0f}/min"
                                  + (f" after your {c.free_minutes} free minutes." if c.free_minutes else "."))
            audit(db, None, "consultation.call_connected", consultation_id=c.id, provider="callerdesk")
        return c

    talk = _pick(data, "TalkDuration", "talk_duration")
    talk_seconds = int(float(talk)) if talk.replace(".", "", 1).isdigit() else 0
    recording = _pick(data, "CallRecordingUrl", "file")
    answered = talk_seconds > 0  # the call-list API says "Not Connected" for some answered calls; talk time is the truth
    if answered and recording.startswith("https://") and not c.recording_url:
        c.recording_url = recording[:500]
        db.flush()  # settling re-reads the row; save the recording first so it isn't lost
    if c.status not in ("connecting", "active"):
        return c  # already settled (a replayed report, or an admin closed it): only the recording is added
    now = utcnow()
    ended = min(_time(_pick(data, "EndTime", "enddatetime")) or now, now)
    placed = min((t for t in (c.requested_at, c.voice_connect_started_at, c.started_at) if t), default=None)
    if placed and talk_seconds > (now - placed).total_seconds() + 60:
        audit(db, None, "telephony.talk_time_clamped", consultation_id=c.id, reported=talk_seconds)
        talk_seconds = max(0, int((now - placed).total_seconds()))
    if not answered:
        c.status = "connecting"  # finish() treats a call that never connected as cancelled, with no charge
        db.flush()  # settling re-reads the row: without this an already-"active" call would be billed by the clock
        finish_consultation(db, c, f"call {status.lower() or 'not answered'}")
        audit(db, None, "consultation.call_not_answered", consultation_id=c.id, status=status, provider="callerdesk")
        return c
    if c.status == "connecting" or not c.started_at:
        c.status = "active"  # the report can arrive without a live event: the call did connect
    c.started_at = ended - timedelta(seconds=talk_seconds)
    db.flush()  # settling re-reads the row with a lock; it must see the call as connected
    finish_consultation(db, c, "call ended", seconds=talk_seconds, ended_at=ended)
    audit(db, None, "consultation.call_report", consultation_id=c.id, talk_seconds=talk_seconds, provider="callerdesk",
          recording=bool(c.recording_url))
    return c


def check_webhook(token: str, ip: str) -> None:
    if not configured() or not hmac.compare_digest(token.encode(), settings.callerdesk_webhook_token.encode()):
        raise HTTPException(404, "Not found")
    allowed = [x.strip() for x in settings.callerdesk_allowed_ips.split(",") if x.strip()]
    if allowed and ip not in allowed:
        raise HTTPException(403, "Not allowed")


# ---- background step: time-limit warnings, missed webhooks, stale calls -----------------------------------

_lock = threading.Lock()
_last = {"live": 0.0, "report": 0.0}


def tick(db: Session) -> list[Consultation]:
    """Runs in the billing loop. Returns consultations whose state changed."""
    from .services import finish_consultation, session_seconds, system_message
    from .notify import push
    if settings.telephony_provider != "callerdesk" or not configured() or not _lock.acquire(blocking=False):
        return []
    changed: list[Consultation] = []
    try:
        open_calls = (db.query(Consultation).filter(Consultation.call_ref.like(PREFIX + "%"),
                                                    Consultation.status.in_(("connecting", "active"))).all())
        if not open_calls:
            return []
        now = utcnow()
        for c in open_calls:
            # No hang-up API: tell both people when the paid time is used up; talk beyond it is not charged.
            if c.status == "active" and c.started_at:
                customer = db.get(User, c.customer_id)
                if (now - c.started_at).total_seconds() >= session_seconds(c, customer) and not c.end_reason:
                    c.end_reason = "time limit reached"  # marker so the warning goes out once; replaced when the call is settled
                    system_message(db, c, "Time limit reached. Please end the call now. Extra time is not charged.")
                    push(db, [c.customer_id, c.astrologer.user_id], "Time limit reached", "Please hang up now. Extra time is not charged.", f"/consult/{c.id}", urgent=True)
                    changed.append(c)
            if now - c.requested_at > REPORT_WAIT:
                c.status = "connecting"  # no report = no proof of talk time: close without charge
                db.flush()  # settling re-reads the row; save the status first
                finish_consultation(db, c, "no call report from CallerDesk")
                changed.append(c)
        mono = time.monotonic()
        if any(c.status == "connecting" for c in open_calls) and mono - _last["live"] > 8:
            _last["live"] = mono
            try:
                for row in live_calls():
                    c = handle_event(db, {**row, "type": "live"})
                    if c and c.status == "active":
                        changed.append(c)
            except CallerDeskError as e:
                log.warning("live-call poll failed: %s", e)
        if any((now - c.requested_at).total_seconds() > 90 for c in open_calls) and mono - _last["report"] > 30:
            _last["report"] = mono
            try:
                for row in call_reports(f"{now + IST:%Y-%m-%d}"):
                    started = _time(_pick(row, "startdatetime"))
                    if started and started >= min(c.requested_at for c in open_calls) - timedelta(minutes=1):
                        c = handle_event(db, row)
                        if c and c.status not in ("connecting", "active"):
                            changed.append(c)
            except CallerDeskError as e:
                log.warning("call-report poll failed: %s", e)
        db.commit()
        return changed
    finally:
        _lock.release()
