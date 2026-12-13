"""Daily horoscope by Vedic sun sign.

The team can write each sign's horoscope for a day in Admin → Daily horoscopes. When they
haven't, the app shows built-in daily guidance: short, positive, practical lines combined
per sign and date (the same for everyone of that sign that day). It is clearly general
guidance, never a prediction about money, health or legal outcomes.
"""
import hashlib
from datetime import date, datetime, timedelta, timezone

from sqlalchemy.orm import Session

from .models import DailyHoroscope

IST = timezone(timedelta(hours=5, minutes=30))

# Sidereal (Vedic) sun signs by birth date, Lahiri-based ranges: (name, english, month, day it starts)
RASHIS = [
    ("Makara", "Capricorn", 1, 14), ("Kumbha", "Aquarius", 2, 13), ("Meena", "Pisces", 3, 14),
    ("Mesha", "Aries", 4, 14), ("Vrishabha", "Taurus", 5, 15), ("Mithuna", "Gemini", 6, 15),
    ("Karka", "Cancer", 7, 16), ("Simha", "Leo", 8, 17), ("Kanya", "Virgo", 9, 17),
    ("Tula", "Libra", 10, 17), ("Vrishchika", "Scorpio", 11, 16), ("Dhanu", "Sagittarius", 12, 16),
]
SIGNS = [r[0] for r in RASHIS]
ENGLISH = {r[0]: r[1] for r in RASHIS}
ELEMENT = {"Mesha": "Fire", "Simha": "Fire", "Dhanu": "Fire", "Vrishabha": "Earth", "Kanya": "Earth", "Makara": "Earth",
           "Mithuna": "Air", "Tula": "Air", "Kumbha": "Air", "Karka": "Water", "Vrishchika": "Water", "Meena": "Water"}


def sun_sign(birth_date: str) -> str:
    _, m, d = (int(x) for x in birth_date.split("-"))
    key = m * 100 + d
    sign = RASHIS[-1][0]  # before 14 Jan is still Dhanu
    for name, _, sm, sd in RASHIS:
        if key >= sm * 100 + sd:
            sign = name
    return sign


def today_ist() -> date:
    return datetime.now(IST).date()


OPENINGS = [
    "A calm start helps you think clearly today.",
    "Your patience is your strength today.",
    "Small, steady steps bring good progress today.",
    "Today rewards honest conversations.",
    "A good day to finish what you started.",
    "Trust your preparation; it shows today.",
    "Keep your plans simple and your focus clear.",
    "Kindness you show today comes back to you.",
]
LOVE = [
    "In relationships, listen more than you speak.",
    "Spend unhurried time with someone close to you.",
    "A short message to an old friend can mean a lot.",
    "Share your feelings gently; you will be understood.",
    "Family time brings comfort this evening.",
    "Avoid old arguments; choose understanding instead.",
]
WORK = [
    "At work, organise your tasks before you begin.",
    "A careful review prevents a small mistake.",
    "Ask for help where you need it; it is welcomed.",
    "Your ideas get noticed when you present them clearly.",
    "Focus on one important task at a time.",
    "Good day to learn something useful for your career.",
]
WELLBEING = [
    "Drink enough water and take a short walk.",
    "A few minutes of quiet breathing will steady you.",
    "Rest well tonight; tomorrow needs your energy.",
    "Keep meals simple and on time.",
    "Step outside for some fresh air.",
    "Put the phone away an hour before sleep.",
]
COLOURS = ["Red", "Orange", "Yellow", "Green", "Blue", "White", "Pink", "Purple", "Gold", "Silver", "Cream", "Maroon"]

# Hindi versions, line for line with the English lists above (same index = same meaning).
HINDI_SIGN = {"Mesha": "मेष", "Vrishabha": "वृषभ", "Mithuna": "मिथुन", "Karka": "कर्क", "Simha": "सिंह", "Kanya": "कन्या",
              "Tula": "तुला", "Vrishchika": "वृश्चिक", "Dhanu": "धनु", "Makara": "मकर", "Kumbha": "कुंभ", "Meena": "मीन"}
OPENINGS_HI = [
    "शांत शुरुआत से आज आप साफ़ सोच पाएंगे।",
    "आज आपका धैर्य ही आपकी ताकत है।",
    "आज छोटे, लगातार कदम अच्छी प्रगति देंगे।",
    "आज ईमानदार बातचीत का फल मिलेगा।",
    "जो काम शुरू किया है, उसे पूरा करने के लिए अच्छा दिन है।",
    "अपनी तैयारी पर भरोसा रखें; आज वह दिखेगी।",
    "योजनाएं सरल रखें और ध्यान साफ़ रखें।",
    "आज की गई दयालुता आपके पास लौटकर आएगी।",
]
LOVE_HI = [
    "रिश्तों में बोलने से ज़्यादा सुनें।",
    "किसी अपने के साथ बिना जल्दबाज़ी के समय बिताएं।",
    "किसी पुराने मित्र को एक छोटा संदेश बहुत मायने रख सकता है।",
    "अपनी भावनाएं प्यार से बताएं; आपको समझा जाएगा।",
    "शाम को परिवार के साथ समय सुकून देगा।",
    "पुरानी बहसें छोड़ें; समझदारी चुनें।",
]
WORK_HI = [
    "काम शुरू करने से पहले अपने कार्य व्यवस्थित करें।",
    "ध्यान से जांच करने से एक छोटी गलती टल जाएगी।",
    "जहां ज़रूरत हो, मदद मांगें; इसका स्वागत होगा।",
    "अपने विचार साफ़ रखें तो वे ध्यान खींचेंगे।",
    "एक समय में एक ज़रूरी काम पर ध्यान दें।",
    "करियर के लिए कुछ उपयोगी सीखने का अच्छा दिन है।",
]
WELLBEING_HI = [
    "पर्याप्त पानी पिएं और थोड़ी देर टहलें।",
    "कुछ मिनट शांत सांस लेने से मन स्थिर होगा।",
    "आज रात अच्छी नींद लें; कल के लिए ऊर्जा चाहिए।",
    "भोजन सादा और समय पर रखें।",
    "थोड़ी ताज़ी हवा के लिए बाहर निकलें।",
    "सोने से एक घंटा पहले फ़ोन दूर रखें।",
]
COLOURS_HI = ["लाल", "नारंगी", "पीला", "हरा", "नीला", "सफ़ेद", "गुलाबी", "बैंगनी", "सुनहरा", "चांदी", "क्रीम", "मैरून"]


def _index(n: int, seed: bytes, salt: str) -> int:
    return hashlib.sha256(seed + salt.encode()).digest()[0] % n


def built_in(sign: str, day: date, lang: str = "en") -> dict:
    """Same lines for English and Hindi readers of a sign on a given day (picked by index)."""
    seed = f"{sign}:{day.isoformat()}".encode()
    hi = lang == "hi"
    parts = (("o", OPENINGS, OPENINGS_HI), ("l", LOVE, LOVE_HI), ("w", WORK, WORK_HI), ("b", WELLBEING, WELLBEING_HI))
    text = " ".join((h if hi else e)[_index(len(e), seed, k)] for k, e, h in parts)
    colour = _index(len(COLOURS), seed, "c")
    return {"text": text, "lucky_colour": (COLOURS_HI if hi else COLOURS)[colour],
            "lucky_number": hashlib.sha256(seed + b"n").digest()[1] % 9 + 1}


def for_sign(db: Session, sign: str, day: date | None = None, lang: str = "en") -> dict:
    day = day or today_ist()
    out = built_in(sign, day, lang)
    row = db.query(DailyHoroscope).filter_by(day=day.isoformat(), sign=sign).first()
    if row and row.text.strip():
        out["text"] = row.text.strip()
    return {"sign": HINDI_SIGN[sign] if lang == "hi" else sign, "english": ENGLISH[sign], "element": ELEMENT[sign], "day": day.isoformat(),
            "written_by_team": bool(row and row.text.strip()), **out}
