"""Daily Panchang computed on the server: tithi, paksha, nakshatra, yoga, karana, moon sign, sunrise,
sunset and Rahu kaal for a place (New Delhi by default).

Positions use the low-precision solar and lunar series from Meeus, "Astronomical Algorithms"
(chapters 25 and 47: the Moon to roughly 0.01 degree, the Sun to roughly 0.01 degree), converted
to sidereal longitudes with the Lahiri ayanamsa. Tithis span 12 degrees and nakshatras 13.3 degrees,
so the result agrees with printed panchangs except within a few minutes of a boundary. End times
are found by bisection to the minute. No external service or data file is needed.
"""
import math
from datetime import date, datetime, time, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))
DELHI = (28.6139, 77.2090)

TITHIS = ["Pratipada", "Dwitiya", "Tritiya", "Chaturthi", "Panchami", "Shashthi", "Saptami", "Ashtami",
          "Navami", "Dashami", "Ekadashi", "Dwadashi", "Trayodashi", "Chaturdashi"]
NAKSHATRAS = ["Ashwini", "Bharani", "Krittika", "Rohini", "Mrigashira", "Ardra", "Punarvasu", "Pushya", "Ashlesha",
              "Magha", "Purva Phalguni", "Uttara Phalguni", "Hasta", "Chitra", "Swati", "Vishakha", "Anuradha", "Jyeshtha",
              "Mula", "Purva Ashadha", "Uttara Ashadha", "Shravana", "Dhanishta", "Shatabhisha", "Purva Bhadrapada",
              "Uttara Bhadrapada", "Revati"]
YOGAS = ["Vishkambha", "Priti", "Ayushman", "Saubhagya", "Shobhana", "Atiganda", "Sukarma", "Dhriti", "Shula", "Ganda",
         "Vriddhi", "Dhruva", "Vyaghata", "Harshana", "Vajra", "Siddhi", "Vyatipata", "Variyana", "Parigha", "Shiva",
         "Siddha", "Sadhya", "Shubha", "Shukla", "Brahma", "Indra", "Vaidhriti"]
MOVABLE_KARANAS = ["Bava", "Balava", "Kaulava", "Taitila", "Garaja", "Vanija", "Vishti"]
RASHIS = ["Mesha", "Vrishabha", "Mithuna", "Karka", "Simha", "Kanya", "Tula", "Vrishchika", "Dhanu", "Makara", "Kumbha", "Meena"]
VARAS = ["Somavara", "Mangalavara", "Budhavara", "Guruvara", "Shukravara", "Shanivara", "Ravivara"]  # Monday first, like date.weekday()
RAHU_SEGMENT = [2, 7, 5, 6, 4, 3, 8]  # 1-based eighth of daylight, Monday first
YAMAGANDA_SEGMENT = [4, 3, 2, 1, 7, 6, 5]
GULIKA_SEGMENT = [6, 5, 4, 3, 2, 1, 7]


def _jd(dt: datetime) -> float:
    """Julian day of an aware datetime (UTC)."""
    dt = dt.astimezone(timezone.utc)
    return dt.timestamp() / 86400.0 + 2440587.5


def _norm(x: float) -> float:
    return x % 360.0


def _sin(deg: float) -> float:
    return math.sin(math.radians(deg))


def sun_longitude(jd: float) -> float:
    """Apparent tropical longitude of the Sun, degrees (Meeus ch. 25, low precision)."""
    t = (jd - 2451545.0) / 36525.0
    l0 = 280.46646 + 36000.76983 * t + 0.0003032 * t * t
    m = 357.52911 + 35999.05029 * t - 0.0001537 * t * t
    c = (1.914602 - 0.004817 * t - 0.000014 * t * t) * _sin(m) + (0.019993 - 0.000101 * t) * _sin(2 * m) + 0.000289 * _sin(3 * m)
    omega = 125.04 - 1934.136 * t
    return _norm(l0 + c - 0.00569 - 0.00478 * _sin(omega))


# Main periodic terms for the Moon's longitude: (D, M, M', F, coefficient in 1e-6 degree), Meeus table 47.A.
_MOON_TERMS = [
    (0, 0, 1, 0, 6288774), (2, 0, -1, 0, 1274027), (2, 0, 0, 0, 658314), (0, 0, 2, 0, 213618), (0, 1, 0, 0, -185116),
    (0, 0, 0, 2, -114332), (2, 0, -2, 0, 58793), (2, -1, -1, 0, 57066), (2, 0, 1, 0, 53322), (2, -1, 0, 0, 45758),
    (0, 1, -1, 0, -40923), (1, 0, 0, 0, -34720), (0, 1, 1, 0, -30383), (2, 0, 0, -2, 15327), (0, 0, 1, 2, -12528),
    (0, 0, 1, -2, 10980), (4, 0, -1, 0, 10675), (0, 0, 3, 0, 10034), (4, 0, -2, 0, 8548), (2, 1, -1, 0, -7888),
    (2, 1, 0, 0, -6766), (1, 0, -1, 0, -5163), (1, 1, 0, 0, 4987), (2, -1, 1, 0, 4036), (2, 0, 2, 0, 3994),
    (4, 0, 0, 0, 3861), (2, 0, -3, 0, 3665), (0, 1, -2, 0, -2689), (2, 0, -1, 2, -2602), (2, -1, -2, 0, 2390),
    (1, 0, 1, 0, -2348), (2, -2, 0, 0, 2236), (0, 1, 2, 0, -2120), (0, 2, 0, 0, -2069), (2, -2, -1, 0, 2048),
    (2, 0, 1, -2, -1773), (2, 0, 0, 2, -1595), (4, -1, -1, 0, 1215), (0, 0, 2, 2, -1110), (3, 0, -1, 0, -892),
    (2, 1, 1, 0, -810), (4, -1, -2, 0, 759), (0, 2, -1, 0, -713), (2, 2, -1, 0, -700), (2, 1, -2, 0, 691),
    (2, -1, 0, -2, 596), (4, 0, 1, 0, 549), (0, 0, 4, 0, 537), (4, -1, 0, 0, 520), (1, 0, -2, 0, -487),
]


def moon_longitude(jd: float) -> float:
    """Tropical longitude of the Moon, degrees (Meeus ch. 47, main terms)."""
    t = (jd - 2451545.0) / 36525.0
    lp = 218.3164477 + 481267.88123421 * t - 0.0015786 * t * t
    d = 297.8501921 + 445267.1114034 * t - 0.0018819 * t * t
    m = 357.5291092 + 35999.0502909 * t - 0.0001536 * t * t
    mp = 134.9633964 + 477198.8675055 * t + 0.0087414 * t * t
    f = 93.2720950 + 483202.0175233 * t - 0.0036539 * t * t
    e = 1 - 0.002516 * t - 0.0000074 * t * t
    total = 0.0
    for cd, cm, cmp, cf, coeff in _MOON_TERMS:
        term = coeff * _sin(cd * d + cm * m + cmp * mp + cf * f)
        if abs(cm) == 1:
            term *= e
        elif abs(cm) == 2:
            term *= e * e
        total += term
    a1 = 119.75 + 131.849 * t
    a2 = 53.09 + 479264.290 * t
    total += 3958 * _sin(a1) + 1962 * _sin(lp - f) + 318 * _sin(a2)
    return _norm(lp + total / 1e6)


def ayanamsa(jd: float) -> float:
    """Lahiri (Chitrapaksha) ayanamsa, degrees: 23.853 at J2000 plus precession."""
    years = (jd - 2451545.0) / 365.25
    return 23.853 + years * 50.2879 / 3600.0


def sidereal(longitude: float, jd: float) -> float:
    return _norm(longitude - ayanamsa(jd))


def _state(jd: float) -> dict:
    sun, moon = sun_longitude(jd), moon_longitude(jd)
    elong = _norm(moon - sun)
    s_sun, s_moon = sidereal(sun, jd), sidereal(moon, jd)
    return {"tithi": int(elong // 12), "nakshatra": int(s_moon // (360 / 27)), "yoga": int(_norm(s_sun + s_moon) // (360 / 27)),
            "karana": int(elong // 6), "rashi": int(s_moon // 30), "sun_rashi": int(s_sun // 30), "elong": elong}


def _ends(dt: datetime, key: str) -> datetime:
    """When the current tithi / nakshatra / yoga / karana ends: the next change, to the minute."""
    start = _state(_jd(dt))[key]
    step = timedelta(hours=2)
    lo, hi = dt, dt + step
    for _ in range(24):  # at most two days ahead
        if _state(_jd(hi))[key] != start:
            break
        lo, hi = hi, hi + step
    while hi - lo > timedelta(minutes=1):
        mid = lo + (hi - lo) / 2
        if _state(_jd(mid))[key] == start:
            lo = mid
        else:
            hi = mid
    return hi


def sun_times(day: date, lat: float, lon: float) -> tuple[datetime, datetime]:
    """Sunrise and sunset (NOAA solar position algorithm), as IST datetimes."""
    def event(rising: bool) -> datetime:
        n = day.timetuple().tm_yday
        lng_hour = lon / 15.0
        t = n + ((6 if rising else 18) - lng_hour) / 24
        m = 0.9856 * t - 3.289
        l = _norm(m + 1.916 * _sin(m) + 0.020 * _sin(2 * m) + 282.634)
        ra = _norm(math.degrees(math.atan(0.91764 * math.tan(math.radians(l)))))
        ra = (ra + (math.floor(l / 90) * 90 - math.floor(ra / 90) * 90)) / 15.0
        sin_dec = 0.39782 * _sin(l)
        cos_dec = math.cos(math.asin(sin_dec))
        cos_h = (math.cos(math.radians(90.833)) - sin_dec * _sin(lat)) / (cos_dec * math.cos(math.radians(lat)))
        cos_h = max(-1.0, min(1.0, cos_h))
        h = (360 - math.degrees(math.acos(cos_h))) if rising else math.degrees(math.acos(cos_h))
        local = h / 15.0 + ra - 0.06571 * t - 6.622
        ut = (local - lng_hour) % 24
        base = datetime.combine(day, time(0), tzinfo=timezone.utc) + timedelta(hours=ut)
        return base.astimezone(IST)
    rise, sett = event(True), event(False)
    if sett < rise:
        sett += timedelta(days=1)
    return rise, sett


def _segment(rise: datetime, sett: datetime, n: int) -> dict:
    part = (sett - rise) / 8
    start = rise + part * (n - 1)
    return {"start": start.isoformat(), "end": (start + part).isoformat()}


def panchang(day: date, lat: float = DELHI[0], lon: float = DELHI[1]) -> dict:
    """The day's panchang as printed: limbs at sunrise, with the time each one ends."""
    rise, sett = sun_times(day, lat, lon)
    s = _state(_jd(rise))
    t = s["tithi"]
    paksha = "Shukla" if t < 15 else "Krishna"
    tithi_name = "Purnima" if t == 14 else "Amavasya" if t == 29 else TITHIS[t % 15]
    k = s["karana"]
    karana = "Kimstughna" if k == 0 else "Shakuni" if k == 57 else "Chatushpada" if k == 58 else "Naga" if k == 59 else MOVABLE_KARANAS[(k - 1) % 7]
    wd = day.weekday()
    return {
        "date": day.isoformat(), "place": {"lat": lat, "lon": lon},
        "vara": VARAS[wd], "weekday": day.strftime("%A"),
        "sunrise": rise.isoformat(), "sunset": sett.isoformat(),
        "tithi": {"name": tithi_name, "number": t % 15 + 1, "paksha": paksha, "ends": _ends(rise, "tithi").isoformat()},
        "nakshatra": {"name": NAKSHATRAS[s["nakshatra"]], "pada": int((sidereal(moon_longitude(_jd(rise)), _jd(rise)) % (360 / 27)) // (360 / 108)) + 1,
                      "ends": _ends(rise, "nakshatra").isoformat()},
        "yoga": {"name": YOGAS[s["yoga"]], "ends": _ends(rise, "yoga").isoformat()},
        "karana": {"name": karana, "ends": _ends(rise, "karana").isoformat()},
        "moon_rashi": RASHIS[s["rashi"]], "sun_rashi": RASHIS[s["sun_rashi"]],
        "moon_phase_percent": round((1 - math.cos(math.radians(s["elong"]))) / 2 * 100),
        "rahu_kaal": _segment(rise, sett, RAHU_SEGMENT[wd]),
        "yamaganda": _segment(rise, sett, YAMAGANDA_SEGMENT[wd]),
        "gulika": _segment(rise, sett, GULIKA_SEGMENT[wd]),
        "abhijit": {"start": (rise + (sett - rise) / 2 - timedelta(minutes=24)).isoformat(),
                    "end": (rise + (sett - rise) / 2 + timedelta(minutes=24)).isoformat()},
    }
