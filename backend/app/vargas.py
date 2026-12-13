"""The sixteen Parashari divisional charts (Shodashvarga), as used by Jagannatha Hora.

Each function maps a sidereal longitude (0-360) to the sign (0 = Mesha) it falls in for that chart.
"""
from __future__ import annotations


def _parts(lon: float, n: int) -> tuple[int, int]:
    """The sign, and which of its n equal parts the longitude falls in."""
    sign = int(lon // 30) % 12
    return sign, min(int((lon % 30) * n / 30), n - 1)


def _odd(sign: int) -> bool:
    return sign % 2 == 0  # Mesha (0) is the first, odd sign


def _mode(sign: int) -> int:
    """0 movable (chara), 1 fixed (sthira), 2 dual (dvisvabhava)."""
    return sign % 3


def d1(lon):
    return int(lon // 30) % 12


def d2(lon):  # Hora: odd signs Sun then Moon, even signs Moon then Sun
    s, p = _parts(lon, 2)
    sun_first = _odd(s)
    return 4 if (p == 0) == sun_first else 3


def d3(lon):  # Drekkana: the sign, its 5th, its 9th
    s, p = _parts(lon, 3)
    return (s + 4 * p) % 12


def d4(lon):  # Chaturthamsha: the sign and its kendras
    s, p = _parts(lon, 4)
    return (s + 3 * p) % 12


def d7(lon):  # Saptamsha: odd from the sign, even from the 7th
    s, p = _parts(lon, 7)
    return (s + p + (0 if _odd(s) else 6)) % 12


def d9(lon):  # Navamsha
    return int(lon * 9 // 30) % 12


def d10(lon):  # Dashamsha: odd from the sign, even from the 9th
    s, p = _parts(lon, 10)
    return (s + p + (0 if _odd(s) else 8)) % 12


def d12(lon):  # Dwadashamsha: from the sign itself
    s, p = _parts(lon, 12)
    return (s + p) % 12


def d16(lon):  # Shodashamsha: movable from Mesha, fixed from Simha, dual from Dhanu
    s, p = _parts(lon, 16)
    return ([0, 4, 8][_mode(s)] + p) % 12


def d20(lon):  # Vimshamsha: movable from Mesha, fixed from Dhanu, dual from Simha
    s, p = _parts(lon, 20)
    return ([0, 8, 4][_mode(s)] + p) % 12


def d24(lon):  # Chaturvimshamsha: odd from Simha, even from Karka
    s, p = _parts(lon, 24)
    return ((4 if _odd(s) else 3) + p) % 12


def d27(lon):  # Bhamsha: fire from Mesha, earth from Karka, air from Tula, water from Makara
    return int(lon * 27 // 30) % 12


def d30(lon):  # Trimshamsha: unequal parts ruled by Mars, Saturn, Jupiter, Mercury, Venus
    s = int(lon // 30) % 12
    deg = lon % 30
    if _odd(s):
        for limit, sign in ((5, 0), (10, 10), (18, 8), (25, 2), (30, 6)):
            if deg < limit:
                return sign
    for limit, sign in ((5, 1), (12, 5), (20, 11), (25, 9), (30, 7)):
        if deg < limit:
            return sign
    return s


def d40(lon):  # Khavedamsha: odd from Mesha, even from Tula
    s, p = _parts(lon, 40)
    return ((0 if _odd(s) else 6) + p) % 12


def d45(lon):  # Akshavedamsha: movable from Mesha, fixed from Simha, dual from Dhanu
    s, p = _parts(lon, 45)
    return ([0, 4, 8][_mode(s)] + p) % 12


def d60(lon):  # Shashtiamsha: from the sign itself
    s, p = _parts(lon, 60)
    return (s + p) % 12


VARGAS = [
    ("D1", "Rasi", "Body, overall life", d1), ("D2", "Hora", "Wealth", d2), ("D3", "Drekkana", "Siblings, courage", d3),
    ("D4", "Chaturthamsha", "Home, property", d4), ("D7", "Saptamsha", "Children", d7), ("D9", "Navamsha", "Marriage, dharma", d9),
    ("D10", "Dashamsha", "Career", d10), ("D12", "Dwadashamsha", "Parents", d12), ("D16", "Shodashamsha", "Vehicles, comforts", d16),
    ("D20", "Vimshamsha", "Spiritual life", d20), ("D24", "Chaturvimshamsha", "Education", d24), ("D27", "Bhamsha", "Strengths", d27),
    ("D30", "Trimshamsha", "Misfortunes", d30), ("D40", "Khavedamsha", "Maternal legacy", d40),
    ("D45", "Akshavedamsha", "Paternal legacy", d45), ("D60", "Shashtiamsha", "Past karma", d60),
]
