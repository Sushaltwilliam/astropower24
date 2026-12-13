"""Admin analytics: trends, breakdowns and comparisons for a chosen period.

Everything is computed in Python from the rows of the period (and the period before it, for the
deltas), so the same numbers come out of SQLite and PostgreSQL. Tables are small enough for that:
a year of consultations is tens of thousands of rows at most.
"""
import csv
import io
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends
from fastapi.responses import Response
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from ..db import get_db
from ..models import Astrologer, Consultation, PaymentOrder, Review, SentMessage, User, WalletTxn, utcnow
from ..security import require_role
from ..services import audit

router = APIRouter(prefix="/admin", tags=["admin"])
admin_only = require_role("admin")

IST = timezone(timedelta(hours=5, minutes=30))
PERIODS = (7, 14, 30, 90, 180, 365)
WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


def _ist(dt: datetime) -> datetime:
    """Naive UTC (how the database stores it) -> aware India time, for 'which day/hour was this'."""
    return dt.replace(tzinfo=timezone.utc).astimezone(IST)


def _pct(part: float, whole: float) -> float:
    return round(100.0 * part / whole, 1) if whole else 0.0


def _period(days: int) -> int:
    return days if days in PERIODS else min(PERIODS, key=lambda p: abs(p - days))


def _bucket_key(dt: datetime, bucket: str) -> str:
    d = _ist(dt).date()
    if bucket == "week":
        d = d - timedelta(days=d.weekday())  # the Monday of that week
    return d.isoformat()


def _buckets(since: datetime, now: datetime, bucket: str) -> list[str]:
    """Every day (or week) between since and now, so the chart has no gaps on quiet days."""
    start = _ist(since).date()
    end = _ist(now).date()
    if bucket == "week":
        start = start - timedelta(days=start.weekday())
    keys = []
    d = start
    while d <= end:
        keys.append(d.isoformat())
        d += timedelta(days=7 if bucket == "week" else 1)
    return keys


def _summary(rows: list[Consultation], new_customers: int, recharge_paise: int, recharge_count: int,
             reviews: list[Review], refund_paise: int) -> dict:
    ended = [c for c in rows if c.status == "ended"]
    paid = [c for c in ended if not c.refunded]
    revenue = sum(c.amount_paise for c in paid)
    minutes = sum(c.billed_minutes for c in paid)
    customers = {c.customer_id for c in ended}
    answered = [c for c in rows if c.status in ("ended", "active")]
    return {
        "revenue_paise": revenue,
        "commission_paise": sum(c.amount_paise - c.astrologer_share_paise for c in paid),
        "expert_share_paise": sum(c.astrologer_share_paise for c in paid),
        "sessions": len(ended),
        "requests": len(rows),
        "minutes": minutes,
        "avg_session_paise": revenue // len(paid) if paid else 0,
        "avg_minutes": round(minutes / len(paid), 1) if paid else 0.0,
        "active_customers": len(customers),
        "new_customers": new_customers,
        "recharge_paise": recharge_paise,
        "recharge_count": recharge_count,
        "refunds": sum(1 for c in ended if c.refunded),
        "refund_paise": refund_paise,
        "completion_rate": _pct(len(answered), len(rows)),
        "avg_rating": round(sum(r.rating for r in reviews) / len(reviews), 2) if reviews else 0.0,
        "reviews": len(reviews),
    }


def compute(db: Session, days: int, kind: str = "") -> dict:
    days = _period(days)
    now = utcnow()
    since = now - timedelta(days=days)
    prev_since = since - timedelta(days=days)
    bucket = "week" if days > 90 else "day"

    q = db.query(Consultation).options(joinedload(Consultation.astrologer), joinedload(Consultation.customer)).filter(
        Consultation.requested_at >= prev_since)
    if kind in ("chat", "call"):
        q = q.filter(Consultation.kind == kind)
    everything = q.all()
    rows = [c for c in everything if c.requested_at >= since]
    prev_rows = [c for c in everything if c.requested_at < since]

    def between(model_col, a, b):
        return (model_col >= a) & (model_col < b)

    new_now = db.query(User).filter(User.role == "customer", User.created_at >= since).count()
    new_prev = db.query(User).filter(User.role == "customer", between(User.created_at, prev_since, since)).count()

    def recharges(a, b):
        n, total = db.query(func.count(WalletTxn.id), func.coalesce(func.sum(WalletTxn.amount_paise), 0)).filter(
            WalletTxn.kind == "recharge", between(WalletTxn.created_at, a, b)).one()
        return int(n), int(total)

    def refunds(a, b):
        return int(db.query(func.coalesce(func.sum(WalletTxn.amount_paise), 0)).filter(
            WalletTxn.kind == "refund", between(WalletTxn.created_at, a, b)).scalar())

    rc_now_n, rc_now = recharges(since, now + timedelta(days=1))
    rc_prev_n, rc_prev = recharges(prev_since, since)
    reviews_all = db.query(Review).filter(Review.created_at >= prev_since).all()
    reviews_now = [r for r in reviews_all if r.created_at >= since]
    reviews_prev = [r for r in reviews_all if r.created_at < since]

    summary = _summary(rows, new_now, rc_now, rc_now_n, reviews_now, refunds(since, now + timedelta(days=1)))
    previous = _summary(prev_rows, new_prev, rc_prev, rc_prev_n, reviews_prev, refunds(prev_since, since))

    # ---- Trend ----
    keys = _buckets(since, now, bucket)
    series = {k: {"date": k, "revenue_paise": 0, "sessions": 0, "minutes": 0, "requests": 0, "new_customers": 0, "recharge_paise": 0}
              for k in keys}
    for c in rows:
        s = series.get(_bucket_key(c.requested_at, bucket))
        if not s:
            continue
        s["requests"] += 1
        if c.status == "ended":
            s["sessions"] += 1
            if not c.refunded:
                s["revenue_paise"] += c.amount_paise
                s["minutes"] += c.billed_minutes
    for (created,) in db.query(User.created_at).filter(User.role == "customer", User.created_at >= since):
        s = series.get(_bucket_key(created, bucket))
        if s:
            s["new_customers"] += 1
    for created, amount in db.query(WalletTxn.created_at, WalletTxn.amount_paise).filter(WalletTxn.kind == "recharge", WalletTxn.created_at >= since):
        s = series.get(_bucket_key(created, bucket))
        if s:
            s["recharge_paise"] += amount

    # ---- Breakdowns ----
    paid = [c for c in rows if c.status == "ended" and not c.refunded]
    by_kind = {}
    for k in ("chat", "call"):
        ks = [c for c in paid if c.kind == k]
        by_kind[k] = {"sessions": len(ks), "revenue_paise": sum(c.amount_paise for c in ks), "minutes": sum(c.billed_minutes for c in ks),
                      "requests": sum(1 for c in rows if c.kind == k)}

    funnel = Counter(c.status for c in rows)
    funnel_out = {"requested": len(rows), "ended": funnel.get("ended", 0), "active": funnel.get("active", 0) + funnel.get("connecting", 0),
                  "waiting": funnel.get("requested", 0), "missed": funnel.get("missed", 0), "rejected": funnel.get("rejected", 0),
                  "cancelled": funnel.get("cancelled", 0)}

    by_hour = [0] * 24
    by_weekday = [0] * 7
    for c in rows:
        local = _ist(c.requested_at)
        by_hour[local.hour] += 1
        by_weekday[local.weekday()] += 1

    experts: dict[int, dict] = {}
    for c in rows:
        e = experts.setdefault(c.astrologer_id, {"id": c.astrologer_id, "name": c.astrologer.display_name, "photo_url": c.astrologer.photo_url,
                                                 "requests": 0, "sessions": 0, "revenue_paise": 0, "minutes": 0, "missed": 0, "ratings": []})
        e["requests"] += 1
        if c.status == "ended":
            e["sessions"] += 1
            if not c.refunded:
                e["revenue_paise"] += c.amount_paise
                e["minutes"] += c.billed_minutes
        elif c.status in ("missed", "rejected"):
            e["missed"] += 1
    for r in reviews_now:
        if r.astrologer_id in experts:
            experts[r.astrologer_id]["ratings"].append(r.rating)
    top_experts = []
    for e in sorted(experts.values(), key=lambda x: (-x["revenue_paise"], -x["sessions"])):
        ratings = e.pop("ratings")
        e["avg_rating"] = round(sum(ratings) / len(ratings), 1) if ratings else 0.0
        e["answer_rate"] = _pct(e["requests"] - e["missed"], e["requests"])
        top_experts.append(e)

    customers: dict[int, dict] = {}
    for c in paid:
        u = customers.setdefault(c.customer_id, {"id": c.customer_id, "name": c.customer.name or "Customer", "sessions": 0, "spend_paise": 0, "minutes": 0})
        u["sessions"] += 1
        u["spend_paise"] += c.amount_paise
        u["minutes"] += c.billed_minutes
    top_customers = sorted(customers.values(), key=lambda x: -x["spend_paise"])[:10]

    skills: dict[str, dict] = {}
    for c in paid:
        name = (c.astrologer.skills or ["General"])[0] or "General"
        s = skills.setdefault(name, {"skill": name, "sessions": 0, "revenue_paise": 0, "minutes": 0})
        s["sessions"] += 1
        s["revenue_paise"] += c.amount_paise
        s["minutes"] += c.billed_minutes
    by_skill = sorted(skills.values(), key=lambda x: -x["revenue_paise"])

    languages: dict[str, dict] = {}
    for c in paid:
        for lang in (c.astrologer.languages or ["Other"])[:1]:
            s = languages.setdefault(lang, {"language": lang, "sessions": 0, "revenue_paise": 0})
            s["sessions"] += 1
            s["revenue_paise"] += c.amount_paise
    by_language = sorted(languages.values(), key=lambda x: -x["revenue_paise"])

    rating_hist = [sum(1 for r in reviews_now if r.rating == star) for star in (1, 2, 3, 4, 5)]

    # ---- Customers: new vs returning, repeat buyers ----
    ended_now = [c for c in rows if c.status == "ended"]
    active_ids = {c.customer_id for c in ended_now}
    seen_before = set()
    if active_ids:
        seen_before = {cid for (cid,) in db.query(Consultation.customer_id).filter(
            Consultation.customer_id.in_(active_ids), Consultation.status == "ended", Consultation.requested_at < since).distinct()}
    per_customer = Counter(c.customer_id for c in ended_now)
    repeat = sum(1 for n in per_customer.values() if n >= 2)
    first_time_revenue = sum(c.amount_paise for c in paid if c.customer_id not in seen_before)
    retention = {
        "active": len(active_ids),
        "returning": len(active_ids & seen_before),
        "first_time": len(active_ids - seen_before),
        "returning_rate": _pct(len(active_ids & seen_before), len(active_ids)),
        "repeat_rate": _pct(repeat, len(active_ids)),
        "first_time_revenue_paise": first_time_revenue,
        "returning_revenue_paise": summary["revenue_paise"] - first_time_revenue,
        "sessions_per_customer": round(len(ended_now) / len(active_ids), 1) if active_ids else 0.0,
    }

    # ---- Money held and collected ----
    balance_total, with_balance = db.query(func.coalesce(func.sum(User.wallet_paise), 0), func.count(User.id)).filter(
        User.role == "customer", User.wallet_paise > 0).one()
    orders = db.query(PaymentOrder.status, func.count(PaymentOrder.id), func.coalesce(func.sum(PaymentOrder.amount_paise), 0)).filter(
        PaymentOrder.created_at >= since).group_by(PaymentOrder.status).all()
    order_stats = {status: {"count": int(n), "paise": int(total)} for status, n, total in orders}
    paid_orders = order_stats.get("paid", {"count": 0, "paise": 0})
    attempts = sum(v["count"] for v in order_stats.values())
    sms_n, sms_cost = db.query(func.count(SentMessage.id), func.coalesce(func.sum(SentMessage.cost_paise), 0)).filter(
        SentMessage.channel == "sms", SentMessage.created_at >= since).one()
    money = {
        "wallet_liability_paise": int(balance_total),
        "customers_with_balance": int(with_balance),
        "payment_attempts": attempts,
        "payments_paid": paid_orders["count"],
        "payment_success_rate": _pct(paid_orders["count"], attempts),
        "payments_failed": order_stats.get("failed", {"count": 0})["count"],
        "sms_count": int(sms_n),
        "sms_cost_paise": int(sms_cost),
    }

    supply = {
        "approved": db.query(Astrologer).filter_by(status="approved").count(),
        "online": db.query(Astrologer).filter_by(status="approved", is_online=True).count(),
        "with_sessions": len([e for e in top_experts if e["sessions"]]),
        "pending": db.query(Astrologer).filter_by(status="pending").count(),
    }

    return {
        "days": days, "kind": kind if kind in ("chat", "call") else "", "bucket": bucket,
        "since": since.isoformat() + "Z", "until": now.isoformat() + "Z",
        "summary": summary, "previous": previous,
        "series": [series[k] for k in keys],
        "by_kind": by_kind, "funnel": funnel_out, "by_hour": by_hour, "by_weekday": by_weekday, "weekday_labels": WEEKDAYS,
        "top_experts": top_experts[:10], "top_customers": top_customers, "by_skill": by_skill, "by_language": by_language,
        "rating_histogram": rating_hist, "retention": retention, "money": money, "supply": supply,
    }


@router.get("/analytics")
def analytics(days: int = 30, kind: str = "", admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    return compute(db, days, kind)


@router.get("/analytics.csv")
def analytics_csv(days: int = 30, kind: str = "", admin: User = Depends(admin_only), db: Session = Depends(get_db)):
    """The trend and the expert table as a spreadsheet, amounts in rupees."""
    data = compute(db, days, kind)
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow([f"AstroPower24 analytics, last {data['days']} days" + (f", {data['kind']} only" if data["kind"] else "")])
    w.writerow([])
    w.writerow(["Period start" if data["bucket"] == "week" else "Date", "Requests", "Sessions", "Minutes", "Revenue (Rs)", "Recharges (Rs)", "New customers"])
    for s in data["series"]:
        w.writerow([s["date"], s["requests"], s["sessions"], s["minutes"], f"{s['revenue_paise'] / 100:.2f}", f"{s['recharge_paise'] / 100:.2f}", s["new_customers"]])
    w.writerow([])
    w.writerow(["Expert", "Requests", "Sessions", "Minutes", "Revenue (Rs)", "Answer rate %", "Avg rating"])
    for e in data["top_experts"]:
        w.writerow([e["name"], e["requests"], e["sessions"], e["minutes"], f"{e['revenue_paise'] / 100:.2f}", e["answer_rate"], e["avg_rating"]])
    w.writerow([])
    w.writerow(["Speciality", "Sessions", "Minutes", "Revenue (Rs)"])
    for s in data["by_skill"]:
        w.writerow([s["skill"], s["sessions"], s["minutes"], f"{s['revenue_paise'] / 100:.2f}"])
    audit(db, admin, "analytics.export", days=data["days"], kind=data["kind"] or "all")
    db.commit()
    return Response(out.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="astropower24-analytics-{utcnow():%Y%m%d}.csv"', "Cache-Control": "no-store"})
