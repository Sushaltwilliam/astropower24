"""GST on wallet recharges, split into the three buckets the accountant files separately.

The company is registered in Rajasthan, so a recharge by a customer in Rajasthan is an intra-state supply
(CGST + SGST, half each); one from any other Indian state is inter-state (IGST); one from outside India is
reported on its own. The rate for each comes from settings, so the accountant can change the treatment of
international customers (for example to 0% for exports) without a code change.
"""
from __future__ import annotations

INDIAN_STATES = [
    "Andaman and Nicobar Islands", "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chandigarh", "Chhattisgarh",
    "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jammu and Kashmir",
    "Jharkhand", "Karnataka", "Kerala", "Ladakh", "Lakshadweep", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya",
    "Mizoram", "Nagaland", "Odisha", "Puducherry", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura",
    "Uttar Pradesh", "Uttarakhand", "West Bengal",
]
OUTSIDE_INDIA = "Outside India"
REGIONS = {"RJ": "Rajasthan (CGST + SGST)", "IN": "Rest of India (IGST)", "INTL": "International"}


def region_for(state: str | None, country: str | None, phone: str | None, home_state: str = "Rajasthan") -> str:
    """RJ, IN or INTL for a customer. The state they chose wins; otherwise a non-Indian phone number means abroad."""
    if country and country.lower() not in ("india", "in"):
        return "INTL"
    if state == OUTSIDE_INDIA:
        return "INTL"
    if state:
        return "RJ" if state.strip().lower() == home_state.lower() else "IN"
    if phone and not phone.startswith("+91"):
        return "INTL"
    return "IN"


def split(amount_paise: int, region: str, gst_percent: float, intl_percent: float) -> dict:
    """GST on a recharge of `amount_paise`, split into CGST/SGST (Rajasthan) or IGST (elsewhere)."""
    rate = intl_percent if region == "INTL" else gst_percent
    gst = int(round(amount_paise * rate / 100))
    if region == "RJ":
        cgst = gst // 2
        return {"gst_paise": gst, "cgst_paise": cgst, "sgst_paise": gst - cgst, "igst_paise": 0, "rate": rate}
    return {"gst_paise": gst, "cgst_paise": 0, "sgst_paise": 0, "igst_paise": gst, "rate": rate}
