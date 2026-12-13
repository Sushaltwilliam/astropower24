"""Birth chart basics and Kundli matching (Ashtakoota / Gun Milan), from the panchang engine.

The birth time is read as India Standard Time. The Moon's sign and nakshatra need the time; without one,
noon is used and the answer says so. The ascendant needs the birthplace's coordinates and is left to the
astrologer. Matching scores the eight kootas out of 36 from both Moon positions; Yoni and Vashya use the
common simplified tables (same, friendly or sworn enemy), which a consultation confirms with full charts.
"""
from datetime import date, datetime, time, timezone
from zoneinfo import ZoneInfo

import ephem

from .panchang import NAKSHATRAS, RASHIS, VARAS

# India's clock as it was on the day: IST, except wartime +06:30 (Oct 1941 - May 1942 and Sep 1942 - Oct 1945).
INDIA = ZoneInfo("Asia/Kolkata")

# ---- Tables by nakshatra (27, Ashwini first) ----
GANA = ["Deva", "Manushya", "Rakshasa", "Manushya", "Deva", "Manushya", "Deva", "Deva", "Rakshasa",
        "Rakshasa", "Manushya", "Manushya", "Deva", "Rakshasa", "Deva", "Rakshasa", "Deva", "Rakshasa",
        "Rakshasa", "Manushya", "Manushya", "Deva", "Rakshasa", "Rakshasa", "Manushya", "Manushya", "Deva"]
NADI = ["Adi", "Madhya", "Antya", "Antya", "Madhya", "Adi", "Adi", "Madhya", "Antya",
        "Antya", "Madhya", "Adi", "Adi", "Madhya", "Antya", "Antya", "Madhya", "Adi",
        "Adi", "Madhya", "Antya", "Antya", "Madhya", "Adi", "Adi", "Madhya", "Antya"]
YONI = ["Horse", "Elephant", "Sheep", "Serpent", "Serpent", "Dog", "Cat", "Sheep", "Cat",
        "Rat", "Rat", "Cow", "Buffalo", "Tiger", "Buffalo", "Tiger", "Deer", "Deer",
        "Dog", "Monkey", "Mongoose", "Monkey", "Lion", "Horse", "Lion", "Cow", "Elephant"]
YONI_ENEMIES = {frozenset(p) for p in (("Horse", "Buffalo"), ("Elephant", "Lion"), ("Sheep", "Monkey"), ("Serpent", "Mongoose"),
                                       ("Dog", "Deer"), ("Cat", "Rat"), ("Cow", "Tiger"))}

# ---- Tables by rashi (12, Mesha first) ----
LORD = ["Mars", "Venus", "Mercury", "Moon", "Sun", "Mercury", "Venus", "Mars", "Jupiter", "Saturn", "Saturn", "Jupiter"]
VARNA = [3, 2, 1, 4, 3, 2, 1, 4, 3, 2, 1, 4]  # 4 Brahmin (water), 3 Kshatriya (fire), 2 Vaishya (earth), 1 Shudra (air)
VASHYA = ["Chatushpada", "Chatushpada", "Manava", "Jalachara", "Vanachara", "Manava", "Manava", "Keeta", "Manava",
          "Jalachara", "Manava", "Jalachara"]
ELEMENT = ["Fire", "Earth", "Air", "Water"] * 3
FRIENDS = {
    "Sun": ({"Moon", "Mars", "Jupiter"}, {"Venus", "Saturn"}),
    "Moon": ({"Sun", "Mercury"}, set()),
    "Mars": ({"Sun", "Moon", "Jupiter"}, {"Mercury"}),
    "Mercury": ({"Sun", "Venus"}, {"Moon"}),
    "Jupiter": ({"Sun", "Moon", "Mars"}, {"Mercury", "Venus"}),
    "Venus": ({"Mercury", "Saturn"}, {"Sun", "Moon"}),
    "Saturn": ({"Mercury", "Venus"}, {"Sun", "Moon", "Mars"}),
}
GANA_SCORE = {("Deva", "Deva"): 6, ("Deva", "Manushya"): 6, ("Deva", "Rakshasa"): 1, ("Manushya", "Deva"): 5,
              ("Manushya", "Manushya"): 6, ("Manushya", "Rakshasa"): 0, ("Rakshasa", "Deva"): 1,
              ("Rakshasa", "Manushya"): 0, ("Rakshasa", "Rakshasa"): 6}


def _moment(birth_date: str, birth_time: str | None) -> tuple[datetime, bool]:
    d = date.fromisoformat(birth_date)
    if birth_time:
        hh, mm = (int(x) for x in birth_time.split(":")[:2])
        return datetime.combine(d, time(hh, mm), tzinfo=INDIA), True
    return datetime.combine(d, time(12, 0), tzinfo=INDIA), False


def birth_chart(birth_date: str, birth_time: str | None = None) -> dict:
    # The same precise Sun and Moon positions (and Lahiri ayanamsa) as the astrologer's full chart, so the customer's
    # Kundli page and the astrologer's chart always agree, even when the Moon sits on a nakshatra boundary.
    from .jyotish import _jd_tt, _tropical, lahiri
    when, timed = _moment(birth_date, birth_time)
    utc = when.astimezone(timezone.utc)
    aya = lahiri(_jd_tt(utc))
    at = ephem.Date(utc.replace(tzinfo=None))
    moon_trop, sun_trop = _tropical(ephem.Moon, at), _tropical(ephem.Sun, at)
    moon, sun = (moon_trop - aya) % 360, (sun_trop - aya) % 360
    rashi, nak = int(moon // 30), int(moon // (360 / 27))
    t = int(((moon_trop - sun_trop) % 360) // 12)
    s = {"rashi": rashi, "sun_rashi": int(sun // 30), "nakshatra": nak}
    return {
        "date": birth_date, "time": birth_time or None, "time_known": timed,
        "moon_rashi": RASHIS[s["rashi"]], "sun_rashi": RASHIS[s["sun_rashi"]],
        "nakshatra": NAKSHATRAS[s["nakshatra"]], "pada": int((moon % (360 / 27)) // (360 / 108)) + 1,
        "nakshatra_lord": ["Ketu", "Venus", "Sun", "Moon", "Mars", "Rahu", "Jupiter", "Saturn", "Mercury"][s["nakshatra"] % 9],
        "rashi_lord": LORD[s["rashi"]], "element": ELEMENT[s["rashi"]],
        "gana": GANA[s["nakshatra"]], "nadi": NADI[s["nakshatra"]], "yoni": YONI[s["nakshatra"]],
        "tithi": ("Purnima" if t == 14 else "Amavasya" if t == 29 else
                  ["Pratipada", "Dwitiya", "Tritiya", "Chaturthi", "Panchami", "Shashthi", "Saptami", "Ashtami", "Navami",
                   "Dashami", "Ekadashi", "Dwadashi", "Trayodashi", "Chaturdashi"][t % 15]),
        "paksha": "Shukla" if t < 15 else "Krishna", "vara": VARAS[when.weekday()],
        "_rashi": s["rashi"], "_nakshatra": s["nakshatra"],
    }


def _friendship(a: str, b: str) -> str:
    friends, enemies = FRIENDS[a]
    return "friend" if b in friends else "enemy" if b in enemies else "neutral"


def _maitri(boy_lord: str, girl_lord: str) -> float:
    if boy_lord == girl_lord:
        return 5
    pair = {_friendship(boy_lord, girl_lord), _friendship(girl_lord, boy_lord)}
    rel = sorted([_friendship(boy_lord, girl_lord), _friendship(girl_lord, boy_lord)])
    table = {("friend", "friend"): 5, ("friend", "neutral"): 4, ("neutral", "neutral"): 3, ("enemy", "friend"): 1,
             ("enemy", "neutral"): 0.5, ("enemy", "enemy"): 0}
    return table[tuple(rel)] if tuple(rel) in table else (1 if "enemy" in pair else 3)


def _tara(from_n: int, to_n: int) -> float:
    count = (to_n - from_n) % 27 + 1
    return 0 if count % 9 in (3, 5, 7) else 1.5


def match(boy: dict, girl: dict) -> dict:
    """Eight kootas, boy's chart against girl's, total out of 36."""
    br, gr, bn, gn = boy["_rashi"], girl["_rashi"], boy["_nakshatra"], girl["_nakshatra"]
    vashya = 2 if VASHYA[br] == VASHYA[gr] else 0 if {VASHYA[br], VASHYA[gr]} == {"Manava", "Vanachara"} else 1
    yoni = 4 if YONI[bn] == YONI[gn] else 0 if frozenset((YONI[bn], YONI[gn])) in YONI_ENEMIES else 2
    distance = (gr - br) % 12 + 1  # count from the boy's rashi to the girl's
    bhakoot = 0 if distance in (2, 12, 5, 9, 6, 8) else 7
    kootas = [
        {"name": "Varna", "max": 1, "score": 1 if VARNA[br] >= VARNA[gr] else 0, "about": "Temperament and work style"},
        {"name": "Vashya", "max": 2, "score": vashya, "about": "Mutual attraction and influence"},
        {"name": "Tara", "max": 3, "score": _tara(gn, bn) + _tara(bn, gn), "about": "Health and wellbeing together"},
        {"name": "Yoni", "max": 4, "score": yoni, "about": "Intimacy and physical compatibility"},
        {"name": "Graha Maitri", "max": 5, "score": _maitri(LORD[br], LORD[gr]), "about": "Friendship of the Moon-sign lords"},
        {"name": "Gana", "max": 6, "score": GANA_SCORE[(GANA[bn], GANA[gn])], "about": "Nature and outlook"},
        {"name": "Bhakoot", "max": 7, "score": bhakoot, "about": "Family welfare and prosperity"},
        {"name": "Nadi", "max": 8, "score": 0 if NADI[bn] == NADI[gn] else 8, "about": "Health of the next generation"},
    ]
    total = sum(k["score"] for k in kootas)
    verdict = ("Excellent match" if total >= 28 else "Very good match" if total >= 24 else "Good match" if total >= 18
               else "Needs an astrologer's review")
    doshas = [n for n, cond in (("Nadi dosha", kootas[7]["score"] == 0), ("Bhakoot dosha", kootas[6]["score"] == 0),
                                ("Gana dosha", kootas[5]["score"] <= 1)) if cond]
    public = lambda c: {k: v for k, v in c.items() if not k.startswith("_")}
    return {"total": total, "max": 36, "verdict": verdict, "doshas": doshas, "kootas": kootas,
            "boy": public(boy), "girl": public(girl)}
