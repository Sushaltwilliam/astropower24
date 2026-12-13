"""Admin revenue report: recharges split into the three GST buckets (Rajasthan, rest of India, international),
platform commission, and the astrologer leaderboard, for a day, week, month or year (India time)."""
import csv
import io
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Astrologer, Consultation, PaymentOrder, User, utcnow
from ..security import require_role
from ..tax import REGIONS

router = APIRouter(prefix="/admin", tags=["revenue"])
admin_only = require_role("admin")
IST = timedelta(hours=5, minutes=30)
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def _window(period: str, offset: int) -> tuple[datetime, datetime, str, list[tuple[datetime, datetime, str]]]:
    """UTC start and end of the chosen India-time period, a label, and its slices for the chart."""
    now = utcnow() + IST
    if period == "day":
        start = now.replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=offset)
        end = start + timedelta(days=1)
        slices = [(start + timedelta(hours=h), start + timedelta(hours=h + 1), f"{h:02d}") for h in range(0, 24)]
        label = f"{start:%d %b %Y}"
    elif period == "week":
        start = (now - timedelta(days=now.weekday())).replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(weeks=offset)
        end = start + timedelta(days=7)
        slices = [(start + timedelta(days=d), start + timedelta(days=d + 1), f"{(start + timedelta(days=d)):%a}") for d in range(7)]
        label = f"{start:%d %b} – {(end - timedelta(days=1)):%d %b %Y}"
    elif period == "month":
        y, m = now.year, now.month - offset
        while m < 1:
            y, m = y - 1, m + 12
        start = datetime(y, m, 1)
        end = datetime(y + (m == 12), m % 12 + 1, 1)
        days = (end - start).days
        slices = [(start + timedelta(days=d), start + timedelta(days=d + 1), str(d + 1)) for d in range(days)]
        label = f"{MONTHS[m - 1]} {y}"
    elif period == "year":
        y = now.year - offset
        start, end = datetime(y, 1, 1), datetime(y + 1, 1, 1)
        slices = [(datetime(y, m, 1), datetime(y + (m == 12), m % 12 + 1, 1), MONTHS[m - 1]) for m in range(1, 13)]
        label = str(y)
    else:
        raise HTTPException(400, "Period must be day, week, month or year")
    # Stored times are UTC: shift the India-time boundaries back.
    return start - IST, end - IST, label, [(a - IST, b - IST, n) for a, b, n in slices]


def _paid_orders(db: Session, start: datetime, end: datetime) -> list[PaymentOrder]:
    return (db.query(PaymentOrder).filter(PaymentOrder.status == "paid", PaymentOrder.created_at >= start,
                                          PaymentOrder.created_at < end).order_by(PaymentOrder.created_at).all())


@router.get("/revenue")
def revenue(period: str = "month", offset: int = 0, _: User = Depends(admin_only), db: Session = Depends(get_db)):
    offset = max(0, min(offset, 60))
    start, end, label, slices = _window(period, offset)
    orders = _paid_orders(db, start, end)

    buckets = {r: {"region": r, "label": REGIONS[r], "recharges": 0, "taxable_paise": 0, "cgst_paise": 0, "sgst_paise": 0,
                   "igst_paise": 0, "gst_paise": 0, "total_paise": 0} for r in REGIONS}
    for o in orders:
        b = buckets.get(o.tax_region or "IN", buckets["IN"])
        gst = o.gst_paise or max(0, (o.payable_paise or o.amount_paise) - o.amount_paise)
        b["recharges"] += 1
        b["taxable_paise"] += o.amount_paise
        b["gst_paise"] += gst
        b["total_paise"] += o.payable_paise or (o.amount_paise + gst)
        if o.tax_region == "RJ" and (o.cgst_paise or o.sgst_paise):
            b["cgst_paise"] += o.cgst_paise
            b["sgst_paise"] += o.sgst_paise
        else:
            b["igst_paise"] += o.igst_paise or gst  # older orders recorded before the split count as IGST
    totals = {k: sum(b[k] for b in buckets.values()) for k in ("recharges", "taxable_paise", "cgst_paise", "sgst_paise", "igst_paise", "gst_paise", "total_paise")}

    series = []
    for a, b, name in slices:
        series.append({"label": name, "total_paise": sum((o.payable_paise or o.amount_paise) for o in orders if a <= o.created_at < b)})

    ended = (db.query(Consultation).filter(Consultation.status == "ended", Consultation.ended_at >= start, Consultation.ended_at < end).all())
    gross = sum(0 if c.refunded else c.amount_paise for c in ended)
    share = sum(0 if c.refunded else c.astrologer_share_paise for c in ended)

    # Leaderboard: demand is every request an astrologer received; earnings are their share of paid sessions.
    demand = dict(db.query(Consultation.astrologer_id, func.count(Consultation.id))
                  .filter(Consultation.requested_at >= start, Consultation.requested_at < end).group_by(Consultation.astrologer_id).all())
    earn: dict[int, dict] = {}
    for c in ended:
        e = earn.setdefault(c.astrologer_id, {"earnings_paise": 0, "minutes": 0, "sessions": 0})
        e["earnings_paise"] += 0 if c.refunded else c.astrologer_share_paise
        e["minutes"] += c.billed_minutes
        e["sessions"] += 1
    ids = set(demand) | set(earn)
    names = {a.id: a.display_name for a in db.query(Astrologer).filter(Astrologer.id.in_(ids))} if ids else {}
    board = [{"astrologer_id": i, "display_name": names.get(i, f"#{i}"), "requests": demand.get(i, 0),
              **earn.get(i, {"earnings_paise": 0, "minutes": 0, "sessions": 0})} for i in ids]

    return {
        "period": period, "offset": offset, "label": label, "start": (start + IST).isoformat(), "end": (end + IST).isoformat(),
        "buckets": list(buckets.values()), "totals": totals, "series": series,
        "consultations": {"sessions": len(ended), "gross_paise": gross, "astrologer_share_paise": share, "commission_paise": gross - share},
        "top_by_demand": sorted(board, key=lambda r: (-r["requests"], -r["earnings_paise"]))[:10],
        "top_by_earnings": sorted(board, key=lambda r: (-r["earnings_paise"], -r["requests"]))[:10],
    }


@router.get("/revenue.csv")
def revenue_csv(period: str = "month", offset: int = 0, _: User = Depends(admin_only), db: Session = Depends(get_db)):
    """One row per paid recharge with its GST split, for the accountant's GST return."""
    start, end, label, _slices = _window(period, max(0, min(offset, 60)))
    users = {}
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["date_ist", "order_id", "customer", "bucket", "state", "taxable_inr", "cgst_inr", "sgst_inr", "igst_inr", "total_inr"])
    for o in _paid_orders(db, start, end):
        if o.user_id not in users:
            u = db.get(User, o.user_id)
            users[o.user_id] = (u.name or u.phone or u.email or f"user {u.id}") if u else ""
        gst = o.gst_paise or max(0, (o.payable_paise or o.amount_paise) - o.amount_paise)
        rj = o.tax_region == "RJ" and (o.cgst_paise or o.sgst_paise)
        w.writerow([f"{o.created_at + IST:%Y-%m-%d %H:%M}", o.provider_order_id, users[o.user_id], REGIONS.get(o.tax_region, o.tax_region),
                    o.tax_state, f"{o.amount_paise / 100:.2f}", f"{(o.cgst_paise if rj else 0) / 100:.2f}",
                    f"{(o.sgst_paise if rj else 0) / 100:.2f}", f"{(0 if rj else (o.igst_paise or gst)) / 100:.2f}",
                    f"{(o.payable_paise or o.amount_paise + gst) / 100:.2f}"])
    name = f"astropower24-revenue-{period}-{label.replace(' ', '-').replace('–', 'to')}.csv"
    return Response(buf.getvalue(), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="{name}"'})
