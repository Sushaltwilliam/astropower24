"""Sponsored astrologers.

An admin switches a paying astrologer's promotion on, with a budget and a cost per click. Customers then see a
random pick of the active campaigns in a slot that is always labelled "Sponsored". Every impression and click is
logged; spend is clicks x cost per click, and a campaign stops showing once its budget is used up. Astrologers see
their own impressions, clicks and spend; admins see everyone's.
"""
import hashlib
import random
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import AdEvent, Astrologer, User, utcnow
from ..schemas import astrologer_out, iso
from ..security import _bearer, client_ip, limiter, require_role, user_from_token
from ..services import audit
from .catalog import EMPTY_STATS, busy_ids, follower_counts, session_stats

public = APIRouter(prefix="/astrologers", tags=["ads"])
panel = APIRouter(prefix="/panel", tags=["ads"])
admin = APIRouter(prefix="/admin", tags=["ads"])

DEDUPE = timedelta(minutes=30)  # one viewer counts once per astrologer per half hour


def _viewer(request: Request, creds: HTTPAuthorizationCredentials | None, db: Session) -> str:
    user = user_from_token(creds.credentials, db) if creds else None
    if user:
        return f"u{user.id}"
    return "ip" + hashlib.sha256(client_ip(request).encode()).hexdigest()[:20]


def _spent(db: Session, aid: int) -> int:
    return int(db.query(func.coalesce(func.sum(AdEvent.cost_paise), 0)).filter(AdEvent.astrologer_id == aid).scalar() or 0)


def _running(db: Session) -> list[Astrologer]:
    """Approved astrologers whose campaign is on and still has budget left."""
    rows = db.query(Astrologer).filter(Astrologer.ad_active.is_(True), Astrologer.status == "approved").all()
    return [a for a in rows if not a.ad_budget_paise or _spent(db, a.id) < a.ad_budget_paise]


def _log(db: Session, aid: int, kind: str, viewer: str, placement: str, cost: int = 0) -> bool:
    """Record an event unless this viewer already produced one for this astrologer within the dedupe window."""
    since = utcnow() - DEDUPE
    seen = (db.query(AdEvent.id).filter(AdEvent.astrologer_id == aid, AdEvent.kind == kind, AdEvent.viewer == viewer,
                                        AdEvent.created_at >= since).first())
    if seen:
        return False
    db.add(AdEvent(astrologer_id=aid, kind=kind, viewer=viewer, placement=placement[:20], cost_paise=cost))
    return True


@public.get("/sponsored")
def sponsored(request: Request, placement: str = "home", limit: int = 2,
              creds: HTTPAuthorizationCredentials | None = Depends(_bearer), db: Session = Depends(get_db)):
    """A random pick of running campaigns, online astrologers first. Each one shown counts as an impression."""
    limiter.check(f"ads:{client_ip(request)}", 600, 3600)
    running = _running(db)
    busy = busy_ids(db)
    online = [a for a in running if a.is_online and a.id not in busy]
    others = [a for a in running if a not in online]
    random.shuffle(online)
    random.shuffle(others)
    picked = (online + others)[:max(1, min(limit, 6))]
    viewer = _viewer(request, creds, db)
    for a in picked:
        _log(db, a.id, "impression", viewer, placement)
    db.commit()
    stats = session_stats(db)
    follows = follower_counts(db)
    return [{**astrologer_out(a, busy=a.id in busy), **stats.get(a.id, EMPTY_STATS),
             "followers": follows.get(a.id, 0), "sponsored": True} for a in picked]


@public.post("/{aid}/ad-click")
def ad_click(aid: int, request: Request, placement: str = "home",
             creds: HTTPAuthorizationCredentials | None = Depends(_bearer), db: Session = Depends(get_db)):
    limiter.check(f"ad-click:{client_ip(request)}", 120, 3600)
    a = db.get(Astrologer, aid)
    if not a or not a.ad_active or a.status != "approved":
        return {"ok": False}
    viewer = _viewer(request, creds, db)
    # Only a click on an ad this viewer was actually shown is charged, and never beyond the budget.
    shown = (db.query(AdEvent.id).filter(AdEvent.astrologer_id == aid, AdEvent.kind == "impression", AdEvent.viewer == viewer,
                                         AdEvent.created_at >= utcnow() - DEDUPE).first())
    cost = a.ad_cpc_paise
    if a.ad_budget_paise:
        cost = min(cost, max(0, a.ad_budget_paise - _spent(db, aid)))
    if not shown or cost <= 0:
        return {"ok": True, "counted": False}
    charged = _log(db, aid, "click", viewer, placement, cost)
    db.commit()
    return {"ok": True, "counted": charged}


def _stats(db: Session, a: Astrologer, days: int = 14) -> dict:
    since = utcnow() - timedelta(days=days)
    rows = (db.query(func.date(AdEvent.created_at), AdEvent.kind, func.count(AdEvent.id), func.coalesce(func.sum(AdEvent.cost_paise), 0))
            .filter(AdEvent.astrologer_id == a.id, AdEvent.created_at >= since)
            .group_by(func.date(AdEvent.created_at), AdEvent.kind).all())
    daily: dict[str, dict] = {}
    for day in range(days - 1, -1, -1):
        d = (utcnow() - timedelta(days=day)).date().isoformat()
        daily[d] = {"date": d, "impressions": 0, "clicks": 0, "spend_paise": 0}
    for d, kind, n, cost in rows:
        key = str(d)[:10]
        if key in daily:
            daily[key]["impressions" if kind == "impression" else "clicks"] += n
            daily[key]["spend_paise"] += int(cost)
    totals = dict(db.query(AdEvent.kind, func.count(AdEvent.id)).filter(AdEvent.astrologer_id == a.id).group_by(AdEvent.kind).all())
    impressions, clicks = totals.get("impression", 0), totals.get("click", 0)
    spent = _spent(db, a.id)
    return {
        "active": a.ad_active, "budget_paise": a.ad_budget_paise, "cpc_paise": a.ad_cpc_paise, "spent_paise": spent,
        "remaining_paise": max(0, a.ad_budget_paise - spent) if a.ad_budget_paise else None,
        "exhausted": bool(a.ad_budget_paise) and spent >= a.ad_budget_paise,
        "impressions": impressions, "clicks": clicks, "ctr": round(clicks / impressions * 100, 1) if impressions else 0.0,
        "daily": list(daily.values()),
    }


@panel.get("/ads")
def my_ads(user: User = Depends(require_role("astrologer")), db: Session = Depends(get_db)):
    """The astrologer's own promotion: impressions, clicks, click rate, spend and budget."""
    return _stats(db, user.astrologer)


class AdSettings(BaseModel):
    active: bool
    budget_paise: int = Field(0, ge=0, le=100_000_000)
    cpc_paise: int = Field(500, ge=100, le=100_000)


@admin.get("/ads")
def all_ads(_: User = Depends(require_role("admin")), db: Session = Depends(get_db)):
    """Every astrologer who has ever been promoted, with totals, for the admin overview."""
    ids = {r[0] for r in db.query(AdEvent.astrologer_id).distinct()} | {a.id for a in db.query(Astrologer).filter(Astrologer.ad_active.is_(True))}
    out = []
    for a in db.query(Astrologer).filter(Astrologer.id.in_(ids)).all() if ids else []:
        s = _stats(db, a, 7)
        out.append({"astrologer_id": a.id, "display_name": a.display_name, **{k: v for k, v in s.items() if k != "daily"}})
    out.sort(key=lambda r: (-r["active"], -r["spent_paise"]))
    return out


@admin.get("/astrologers/{aid}/ads")
def astro_ads(aid: int, _: User = Depends(require_role("admin")), db: Session = Depends(get_db)):
    a = db.get(Astrologer, aid)
    if not a:
        raise HTTPException(404, "Not found")
    return _stats(db, a)


@admin.put("/astrologers/{aid}/ads")
def set_ads(aid: int, body: AdSettings, user: User = Depends(require_role("admin")), db: Session = Depends(get_db)):
    a = db.get(Astrologer, aid)
    if not a:
        raise HTTPException(404, "Not found")
    if body.active and a.status != "approved":
        raise HTTPException(400, "Only approved astrologers can be promoted")
    a.ad_active, a.ad_budget_paise, a.ad_cpc_paise = body.active, body.budget_paise, body.cpc_paise
    audit(db, user, "astrologer.ads", astrologer_id=aid, active=body.active, budget_paise=body.budget_paise, cpc_paise=body.cpc_paise)
    db.commit()
    return _stats(db, a)


__all__ = ["public", "panel", "admin", "iso"]
