"""Kundli details (the Avakahada chakra astrologers read before matching or naming) and numerology, for the astrologer's
chart screen. Uses the same tables as Kundli matching and the same life-path rule as the customer's Numerology page.
"""
from __future__ import annotations

from datetime import date, datetime

from .astro_tools import FRIENDS, GANA, NADI, VARNA, VASHYA, YONI
from .panchang import MOVABLE_KARANAS, NAKSHATRAS, TITHIS, YOGAS

SIGNS = ["Mesha", "Vrishabha", "Mithuna", "Karka", "Simha", "Kanya", "Tula", "Vrishchika", "Dhanu", "Makara", "Kumbha", "Meena"]
SIGNS_EN = ["Aries", "Taurus", "Gemini", "Cancer", "Leo", "Virgo", "Libra", "Scorpio", "Sagittarius", "Capricorn", "Aquarius", "Pisces"]
SIGN_LORD = ["Mars", "Venus", "Mercury", "Moon", "Sun", "Mercury", "Venus", "Mars", "Jupiter", "Saturn", "Saturn", "Jupiter"]
NAK_LORD = ["Ketu", "Venus", "Sun", "Moon", "Mars", "Rahu", "Jupiter", "Saturn", "Mercury"]
VARNA_NAME = {4: "Brahmin", 3: "Kshatriya", 2: "Vaishya", 1: "Shudra"}
VARAS = ["Somavara (Monday)", "Mangalavara (Tuesday)", "Budhavara (Wednesday)", "Guruvara (Thursday)",
         "Shukravara (Friday)", "Shanivara (Saturday)", "Ravivara (Sunday)"]
ELEMENT = ["Fire (Agni)", "Earth (Prithvi)", "Air (Vayu)", "Water (Jala)"]

# Name syllables (namakshar) for each pada of each nakshatra, Ashwini first.
NAMAKSHAR = [
    ["Chu", "Che", "Cho", "La"], ["Li", "Lu", "Le", "Lo"], ["A", "I", "U", "E"], ["O", "Va", "Vi", "Vu"], ["Ve", "Vo", "Ka", "Ki"],
    ["Ku", "Gha", "Ng", "Chha"], ["Ke", "Ko", "Ha", "Hi"], ["Hu", "He", "Ho", "Da"], ["Di", "Du", "De", "Do"], ["Ma", "Mi", "Mu", "Me"],
    ["Mo", "Ta", "Ti", "Tu"], ["Te", "To", "Pa", "Pi"], ["Pu", "Sha", "Na", "Tha"], ["Pe", "Po", "Ra", "Ri"], ["Ru", "Re", "Ro", "Ta"],
    ["Ti", "Tu", "Te", "To"], ["Na", "Ni", "Nu", "Ne"], ["No", "Ya", "Yi", "Yu"], ["Ye", "Yo", "Bha", "Bhi"], ["Bhu", "Dha", "Pha", "Dha"],
    ["Be", "Bo", "Ja", "Ji"], ["Ju", "Je", "Jo", "Gha"], ["Ga", "Gi", "Gu", "Ge"], ["Go", "Sa", "Si", "Su"], ["Se", "So", "Da", "Di"],
    ["Du", "Tha", "Jha", "Na"], ["De", "Do", "Cha", "Chi"],
]

# ---- Numerology ----
NUMBER_PLANET = {1: "Sun", 2: "Moon", 3: "Jupiter", 4: "Rahu", 5: "Mercury", 6: "Venus", 7: "Ketu", 8: "Saturn", 9: "Mars"}
PLANET_DAY = {"Sun": "Sunday", "Moon": "Monday", "Mars": "Tuesday", "Mercury": "Wednesday", "Jupiter": "Thursday",
              "Venus": "Friday", "Saturn": "Saturday", "Rahu": "Saturday", "Ketu": "Tuesday"}
PLANET_COLOUR = {"Sun": "Gold, orange", "Moon": "White, cream", "Mars": "Red", "Mercury": "Green", "Jupiter": "Yellow",
                 "Venus": "White, pink", "Saturn": "Black, dark blue", "Rahu": "Grey, blue", "Ketu": "Smoky grey, multicolour"}
PLANET_GEM = {"Sun": "Ruby (Manik)", "Moon": "Pearl (Moti)", "Mars": "Red coral (Moonga)", "Mercury": "Emerald (Panna)",
              "Jupiter": "Yellow sapphire (Pukhraj)", "Venus": "Diamond (Heera)", "Saturn": "Blue sapphire (Neelam)",
              "Rahu": "Hessonite (Gomed)", "Ketu": "Cat's eye (Lehsunia)"}
NUMBER_TITLE = {1: "The Leader", 2: "The Peacemaker", 3: "The Communicator", 4: "The Builder", 5: "The Explorer",
                6: "The Nurturer", 7: "The Seeker", 8: "The Achiever", 9: "The Humanitarian", 11: "The Visionary",
                22: "The Master Builder", 33: "The Master Teacher"}
# Chaldean values, the system most Indian numerologists use for names (no letter is worth 9).
CHALDEAN = {**dict.fromkeys("AIJQY", 1), **dict.fromkeys("BKR", 2), **dict.fromkeys("CGLS", 3), **dict.fromkeys("DMT", 4),
            **dict.fromkeys("EHNX", 5), **dict.fromkeys("UVW", 6), **dict.fromkeys("OZ", 7), **dict.fromkeys("FP", 8)}


def _reduce(n: int, keep_master: bool = False) -> int:
    while n > 9 and not (keep_master and n in (11, 22, 33)):
        n = sum(int(c) for c in str(n))
    return n


def _relation(a: str, b: str) -> str:
    """How two ruling planets get on, for name-number advice. Rahu acts like Saturn and Ketu like Mars."""
    a = {"Rahu": "Saturn", "Ketu": "Mars"}.get(a, a)
    b = {"Rahu": "Saturn", "Ketu": "Mars"}.get(b, b)
    if a == b:
        return "same"
    friends, enemies = FRIENDS[a]
    return "friendly" if b in friends else "unfriendly" if b in enemies else "neutral"


def numerology(birth_date: str, name: str | None, today: date | None = None) -> dict:
    y, m, d = (int(x) for x in birth_date.split("-"))
    today = today or date.today()
    moolank = _reduce(d)
    life_path = _reduce(_reduce(y, True) + _reduce(m, True) + _reduce(d, True), True)
    bhagyank = _reduce(sum(int(c) for c in f"{d:02d}{m:02d}{y}"))
    personal_year = _reduce(_reduce(m) + _reduce(d) + _reduce(today.year))
    letters = [c for c in (name or "").upper() if c in CHALDEAN]
    name_total = sum(CHALDEAN[c] for c in letters)
    name_number = _reduce(name_total) if letters else None
    ruler = NUMBER_PLANET[moolank]
    # Lo Shu grid: how often each digit 1-9 appears in the date of birth (zeros are ignored).
    digits = [int(c) for c in f"{d:02d}{m:02d}{y}" if c != "0"]
    counts = {n: digits.count(n) for n in range(1, 10)}
    out = {
        "moolank": moolank, "moolank_planet": ruler, "moolank_title": NUMBER_TITLE[moolank],
        "bhagyank": bhagyank, "bhagyank_planet": NUMBER_PLANET[bhagyank], "bhagyank_title": NUMBER_TITLE[bhagyank],
        "life_path": life_path, "life_path_title": NUMBER_TITLE.get(life_path, NUMBER_TITLE[_reduce(life_path)]),
        "personal_year": personal_year, "year": today.year,
        "lucky": {"day": PLANET_DAY[ruler], "colour": PLANET_COLOUR[ruler], "gem": PLANET_GEM[ruler],
                  "numbers": sorted({moolank, bhagyank})},
        "lo_shu": {"counts": counts, "missing": [n for n in range(1, 10) if counts[n] == 0],
                   "repeated": [n for n in range(1, 10) if counts[n] > 1]},
        "name": None,
    }
    if name_number:
        rel = _relation(NUMBER_PLANET[name_number], ruler)
        out["name"] = {
            "text": name, "total": name_total, "number": name_number, "planet": NUMBER_PLANET[name_number],
            "with_moolank": rel,
            "advice": {"same": "Name number matches the Moolank: very supportive.",
                       "friendly": "Name number is friendly with the Moolank: supportive.",
                       "neutral": "Name number is neutral to the Moolank: acceptable.",
                       "unfriendly": "Name number is unfriendly to the Moolank: a spelling change may be suggested."}[rel],
        }
    return out


def kundli_details(points: list[dict], local: datetime) -> dict:
    """Avakahada chakra and birth panchang from the chart's sidereal positions."""
    lon = {p["name"]: p["longitude"] for p in points}
    moon, sun = lon["Moon"], lon["Sun"]
    rashi = int(moon // 30)
    nak = int(moon // (360 / 27))
    pada = int((moon % (360 / 27)) // (360 / 108)) + 1
    elong = (moon - sun) % 360
    t = int(elong // 12)
    k = int(elong // 6)
    karana = ("Kimstughna" if k == 0 else "Shakuni" if k == 57 else "Chatushpada" if k == 58 else "Naga" if k == 59
              else MOVABLE_KARANAS[(k - 1) % 7])
    sun_sign = int(sun // 30)
    lagna = int(lon["Lagna"] // 30)
    return {
        "varna": VARNA_NAME[VARNA[rashi]], "vashya": VASHYA[rashi], "yoni": YONI[nak], "gana": GANA[nak], "nadi": NADI[nak],
        "rashi": SIGNS[rashi], "rashi_en": SIGNS_EN[rashi], "rashi_lord": SIGN_LORD[rashi],
        "nakshatra": NAKSHATRAS[nak], "pada": pada, "nakshatra_lord": NAK_LORD[nak % 9],
        "lagna": SIGNS[lagna], "lagna_lord": SIGN_LORD[lagna], "element": ELEMENT[rashi % 4],
        "sun_sign": SIGNS[sun_sign], "western_sign": SIGNS_EN[int(next(p["tropical"] for p in points if p["name"] == "Sun") // 30)],
        "tithi": "Purnima" if t == 14 else "Amavasya" if t == 29 else TITHIS[t % 15], "paksha": "Shukla" if t < 15 else "Krishna",
        "yoga": YOGAS[int(((sun + moon) % 360) // (360 / 27))], "karana": karana, "vara": VARAS[local.weekday()],
        "namakshar": NAMAKSHAR[nak], "namakshar_pada": NAMAKSHAR[nak][pada - 1],
    }
