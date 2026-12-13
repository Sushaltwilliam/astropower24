"""Vedic birth charts for astrologers: D-1 (Rasi, with Lagna) and D-9 (Navamsha), planet details and Vimshottari dasha.

The settings follow Jagannatha Hora's defaults so the numbers match what astrologers already use: sidereal zodiac with the
Lahiri (Chitrapaksha) ayanamsa, whole-sign houses from the Lagna, mean Rahu/Ketu, and a 365.2425-day dasha year.
Planet positions come from PyEphem (VSOP87 / ELP), accurate to well under an arc-minute.
"""
from __future__ import annotations

import math
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

import ephem

from app import insights, kundli_numerology, places
from app.vargas import VARGAS

SIGNS = ["Mesha", "Vrishabha", "Mithuna", "Karka", "Simha", "Kanya", "Tula", "Vrishchika", "Dhanu", "Makara", "Kumbha", "Meena"]
SIGNS_EN = ["Aries", "Taurus", "Gemini", "Cancer", "Leo", "Virgo", "Libra", "Scorpio", "Sagittarius", "Capricorn", "Aquarius", "Pisces"]
SIGN_LORD = ["Mars", "Venus", "Mercury", "Moon", "Sun", "Mercury", "Venus", "Mars", "Jupiter", "Saturn", "Saturn", "Jupiter"]
NAKSHATRAS = ["Ashwini", "Bharani", "Krittika", "Rohini", "Mrigashira", "Ardra", "Punarvasu", "Pushya", "Ashlesha", "Magha",
              "Purva Phalguni", "Uttara Phalguni", "Hasta", "Chitra", "Swati", "Vishakha", "Anuradha", "Jyeshtha", "Mula",
              "Purva Ashadha", "Uttara Ashadha", "Shravana", "Dhanishta", "Shatabhisha", "Purva Bhadrapada", "Uttara Bhadrapada", "Revati"]
DASHA_ORDER = ["Ketu", "Venus", "Sun", "Moon", "Mars", "Rahu", "Jupiter", "Saturn", "Mercury"]
DASHA_YEARS = {"Ketu": 7, "Venus": 20, "Sun": 6, "Moon": 10, "Mars": 7, "Rahu": 18, "Jupiter": 16, "Saturn": 19, "Mercury": 17}
YEAR_DAYS = 365.2425
NAK = 360 / 27

PLANETS = [("Sun", "Su", ephem.Sun), ("Moon", "Mo", ephem.Moon), ("Mars", "Ma", ephem.Mars), ("Mercury", "Me", ephem.Mercury),
           ("Jupiter", "Ju", ephem.Jupiter), ("Venus", "Ve", ephem.Venus), ("Saturn", "Sa", ephem.Saturn)]
# Exaltation and debilitation signs (0 = Mesha), for the planet table.
EXALT = {"Sun": 0, "Moon": 1, "Mars": 9, "Mercury": 5, "Jupiter": 3, "Venus": 11, "Saturn": 6, "Rahu": 1, "Ketu": 7}
OWN = {"Sun": {4}, "Moon": {3}, "Mars": {0, 7}, "Mercury": {2, 5}, "Jupiter": {8, 11}, "Venus": {1, 6}, "Saturn": {9, 10}}

DEFAULT_PLACE = ("New Delhi", 28.6139, 77.2090, places.IN)


def _jd_tt(utc: datetime) -> float:
    return utc.timestamp() / 86400.0 + 2440587.5


def lahiri(jd: float) -> float:
    """Lahiri (Chitrapaksha) ayanamsa in degrees: 23°51'25.5" at J2000 plus general precession (IAU 2006)."""
    t = (jd - 2451545.0) / 36525.0
    return 23.857092 + (5028.796195 * t + 1.1054348 * t * t) / 3600.0


def _nutation_lon(jd: float) -> float:
    """Nutation in longitude, degrees (Meeus ch. 22, accurate to about 0.5 arc-second)."""
    t = (jd - 2451545.0) / 36525.0
    om = math.radians(125.04452 - 1934.136261 * t)
    ls = math.radians(280.4665 + 36000.7698 * t)
    lm = math.radians(218.3165 + 481267.8813 * t)
    return (-17.20 * math.sin(om) - 1.32 * math.sin(2 * ls) - 0.23 * math.sin(2 * lm) + 0.21 * math.sin(2 * om)) / 3600


def _tropical(body_cls, when: ephem.Date) -> float:
    """Apparent longitude (light-time and aberration included) on the mean equinox of date: what Swiss Ephemeris,
    and so JHora, use for sidereal charts. Apparent RA/Dec carry nutation too, which sidereal positions leave out."""
    b = body_cls()
    b.compute(when, epoch=when)
    apparent = math.degrees(float(ephem.Ecliptic(ephem.Equatorial(b.ra, b.dec, epoch=when), epoch=when).lon))
    jd = float(when) + 2415020.0  # ephem dates count days from 1899-12-31 12:00
    return (apparent - _nutation_lon(jd)) % 360


def _mean_node(jd: float) -> float:
    """Mean longitude of the Moon's ascending node (Rahu), tropical degrees (Meeus 47.7)."""
    t = (jd - 2451545.0) / 36525.0
    return (125.0445479 - 1934.1362891 * t + 0.0020754 * t * t + t ** 3 / 467441 - t ** 4 / 60616000) % 360


def _ascendant(utc: datetime, lat: float, lon: float) -> float:
    """Tropical ecliptic longitude of the rising point."""
    obs = ephem.Observer()
    obs.lat, obs.lon, obs.date, obs.pressure = str(lat), str(lon), ephem.Date(utc), 0
    jd = _jd_tt(utc)
    t = (jd - 2451545.0) / 36525.0
    eps = math.radians(23.4392911 - 0.0130042 * t)
    # Local mean sidereal time: apparent minus the equation of the equinoxes, so the Lagna is on the mean equinox
    # like the planets (and like Swiss Ephemeris / JHora sidereal charts).
    ramc = float(obs.sidereal_time()) - math.radians(_nutation_lon(jd)) * math.cos(eps)
    phi = math.radians(lat)
    asc = math.degrees(math.atan2(math.cos(ramc), -(math.sin(ramc) * math.cos(eps) + math.tan(phi) * math.sin(eps))))
    return asc % 360


def _dms(x: float) -> str:
    d = int(x)
    m = int(round((x - d) * 60))
    if m == 60:
        d, m = d + 1, 0
    return f"{d}°{m:02d}'"


def _dignity(name: str, sign: int) -> str | None:
    if name in EXALT:
        if EXALT[name] == sign:
            return "Exalted"
        if (EXALT[name] + 6) % 12 == sign:
            return "Debilitated"
    if sign in OWN.get(name, ()):
        return "Own sign"
    return None


def navamsa(lon: float) -> int:
    """D-9 sign of a sidereal longitude: each sign is cut in nine 3°20' parts, counted on from Mesha."""
    return int(lon * 9 // 30) % 12


def _point(name: str, abbr: str, lon: float, lagna_sign: int, retro: bool = False) -> dict:
    sign = int(lon // 30)
    n = int(lon // NAK)
    return {
        "name": name, "abbr": abbr, "longitude": round(lon, 4), "sign": sign, "sign_name": SIGNS[sign],
        "degree": _dms(lon % 30), "house": (sign - lagna_sign) % 12 + 1, "retro": retro,
        "nakshatra": NAKSHATRAS[n], "pada": int((lon % NAK) // (NAK / 4)) + 1, "nakshatra_lord": DASHA_ORDER[n % 9],
        "navamsa": navamsa(lon), "dignity": _dignity(name, sign),
    }


def _sub_periods(parent: str, start: datetime, end: datetime, now: datetime) -> tuple[list[dict], tuple | None]:
    """Split one dasha period into its nine sub-periods (Vimshottari proportions, starting from the parent's own
    lord), and return them with the one running now."""
    total = (end - start).total_seconds()
    j0 = DASHA_ORDER.index(parent)
    out, running, cursor = [], None, start
    for k in range(9):
        lord = DASHA_ORDER[(j0 + k) % 9]
        sub_end = end if k == 8 else cursor + timedelta(seconds=total * DASHA_YEARS[lord] / 120)
        live = cursor <= now < sub_end
        out.append({"lord": lord, "start": cursor.date().isoformat(), "end": sub_end.date().isoformat(), "current": live})
        if live:
            running = (lord, cursor, sub_end)
        cursor = sub_end
    return out, running


def _dashas(moon_lon: float, birth: datetime, now: datetime) -> dict:
    """Vimshottari mahadashas from birth, with the antardashas of the running one."""
    n = int(moon_lon // NAK)
    start_lord = DASHA_ORDER[n % 9]
    left = 1 - (moon_lon % NAK) / NAK  # share of the first dasha still to run at birth
    first_years = DASHA_YEARS[start_lord]
    # Back-date the first dasha's start so every period has its full length.
    cursor = birth - timedelta(days=first_years * (1 - left) * YEAR_DAYS)
    i0 = DASHA_ORDER.index(start_lord)
    mahas, current = [], None
    for k in range(10):  # 120 years and a little more
        lord = DASHA_ORDER[(i0 + k) % 9]
        end = cursor + timedelta(days=DASHA_YEARS[lord] * YEAR_DAYS)
        item = {"lord": lord, "years": DASHA_YEARS[lord], "start": cursor.date().isoformat(), "end": end.date().isoformat()}
        mahas.append(item)
        if cursor <= now < end:
            current = (lord, cursor, end)
        cursor = end
    out = {"balance_years": round(first_years * left, 2), "balance_lord": start_lord, "mahadashas": mahas, "current": None}
    if current:
        lord, start, end = current
        antars, antar = _sub_periods(lord, start, end, now)
        out["current"] = {"lord": lord, "years": DASHA_YEARS[lord], "start": start.date().isoformat(), "end": end.date().isoformat(),
                          "antardashas": antars}
        # The running chain, four levels deep: Mahadasha > Antardasha > Pratyantar > Sookshma.
        chain = [{"level": "Mahadasha", "lord": lord, "start": start.date().isoformat(), "end": end.date().isoformat()}]
        if antar:
            pratyantars, pratyantar = _sub_periods(antar[0], antar[1], antar[2], now)
            out["current"]["pratyantardashas"] = pratyantars
            chain.append({"level": "Antardasha", "lord": antar[0], "start": antar[1].date().isoformat(), "end": antar[2].date().isoformat()})
            if pratyantar:
                sookshmas, sookshma = _sub_periods(pratyantar[0], pratyantar[1], pratyantar[2], now)
                out["current"]["sookshmadashas"] = sookshmas
                chain.append({"level": "Pratyantar", "lord": pratyantar[0], "start": pratyantar[1].date().isoformat(), "end": pratyantar[2].date().isoformat()})
                if sookshma:
                    chain.append({"level": "Sookshma", "lord": sookshma[0], "start": sookshma[1].date().isoformat(), "end": sookshma[2].date().isoformat()})
        out["running"] = chain
    return out


def transit_signs(now: datetime) -> dict[str, int]:
    """Today's sidereal signs of the slow movers that drive Sade Sati and the big transits."""
    utc = now.astimezone(timezone.utc).replace(tzinfo=None)
    when = ephem.Date(utc)
    aya = lahiri(_jd_tt(now.astimezone(timezone.utc)))
    sid = lambda trop: int(((trop - aya) % 360) // 30)  # noqa: E731
    return {"Saturn": sid(_tropical(ephem.Saturn, when)), "Jupiter": sid(_tropical(ephem.Jupiter, when)),
            "Rahu": sid(_mean_node(_jd_tt(now.astimezone(timezone.utc))))}


def chart(birth_date: str, birth_time: str | None, birth_place: str | None, now: datetime | None = None) -> dict:
    """Everything an astrologer needs to read a chart at a glance."""
    found = places.find(birth_place)
    place_name, lat, lon, tz = found or DEFAULT_PLACE
    d = date.fromisoformat(birth_date)
    time_known = bool(birth_time)
    hh, mm = (int(x) for x in (birth_time or "12:00").split(":")[:2])
    local = datetime.combine(d, time(hh, mm), tzinfo=ZoneInfo(tz))
    utc = local.astimezone(timezone.utc)
    when = ephem.Date(utc.replace(tzinfo=None))
    jd = _jd_tt(utc)
    aya = lahiri(jd)
    sid = lambda trop: (trop - aya) % 360  # noqa: E731

    lagna = sid(_ascendant(utc.replace(tzinfo=None), lat, lon))
    lagna_sign = int(lagna // 30)

    later = ephem.Date(when + 1)
    points = [_point("Lagna", "As", lagna, lagna_sign)]
    for name, abbr, cls in PLANETS:
        a, b = _tropical(cls, when), _tropical(cls, later)
        retro = name not in ("Sun", "Moon") and ((b - a + 540) % 360 - 180) < 0
        points.append(_point(name, abbr, sid(a), lagna_sign, retro))
    rahu = sid(_mean_node(jd))
    points.append(_point("Rahu", "Ra", rahu, lagna_sign, True))
    points.append(_point("Ketu", "Ke", (rahu + 180) % 360, lagna_sign, True))
    for p in points:  # tropical positions, for the Western wheel
        p["tropical"] = round((p["longitude"] + aya) % 360, 4)

    def houses(sign_of) -> list[dict]:
        """Twelve signs from Mesha, each with the planets in it, plus which sign rises."""
        cells = [{"sign": s, "planets": []} for s in range(12)]
        for p in points[1:]:
            cells[sign_of(p)]["planets"].append(p["abbr"] + ("(R)" if p["retro"] and p["abbr"] not in ("Ra", "Ke") else ""))
        return cells

    moon = next(p for p in points if p["name"] == "Moon")
    now = now or datetime.now(timezone.utc)
    dasha = _dashas(moon["longitude"], utc, now)
    notes = []
    if not time_known:
        notes.append("Birth time not given: drawn for 12:00 noon, so the Lagna and houses are not reliable.")
    if not found:
        notes.append(f"Birth place “{birth_place or 'not given'}” was not recognised: New Delhi coordinates were used.")
    return {
        "input": {"date": birth_date, "time": birth_time or None, "place": birth_place or None,
                  "matched_place": place_name if found else None, "latitude": round(lat, 4), "longitude": round(lon, 4),
                  "timezone": tz, "utc_offset": local.strftime("%z")[:3] + ":" + local.strftime("%z")[3:]},
        "settings": {"ayanamsa": "Lahiri (Chitrapaksha)", "ayanamsa_value": _dms(aya), "nodes": "Mean", "houses": "Whole sign"},
        "time_known": time_known, "place_found": bool(found), "notes": notes,
        "lagna": {"sign": lagna_sign, "sign_name": SIGNS[lagna_sign], "degree": _dms(lagna % 30), "lord": SIGN_LORD[lagna_sign],
                  "navamsa": navamsa(lagna)},
        "moon": {"sign_name": SIGNS[moon["sign"]], "nakshatra": moon["nakshatra"], "pada": moon["pada"]},
        "points": points,
        "d1": {"ascendant": lagna_sign, "cells": houses(lambda p: p["sign"])},
        "d9": {"ascendant": navamsa(lagna), "cells": houses(lambda p: p["navamsa"])},
        # Every Shodashvarga chart, drawable like D-1 and D-9 (D-2 Hora, D-3 Drekkana, D-10 Dashamsha, ...).
        "vargas": {code: {"name": name, "use": use, "ascendant": fn(lagna),
                          "cells": houses(lambda p, fn=fn: fn(p["longitude"]))}
                   for code, name, use, fn in VARGAS},
        "dasha": dasha,
        "insights": insights.read(lagna, points, dasha, transit_signs(now), time_known),
        "kundli": kundli_numerology.kundli_details(points, local),
    }
