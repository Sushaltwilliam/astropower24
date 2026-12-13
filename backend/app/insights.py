"""Rule-based reading aids for astrologers: yogas, doshas, dignities across all sixteen vargas, the running dasha and
topic snapshots. Every finding comes from a fixed classical rule, so the same chart always gives the same list.

Findings are prompts for the astrologer to check, not predictions for the customer.
"""
from __future__ import annotations

from app.vargas import VARGAS

SIGNS = ["Mesha", "Vrishabha", "Mithuna", "Karka", "Simha", "Kanya", "Tula", "Vrishchika", "Dhanu", "Makara", "Kumbha", "Meena"]
LORD = ["Mars", "Venus", "Mercury", "Moon", "Sun", "Mercury", "Venus", "Mars", "Jupiter", "Saturn", "Saturn", "Jupiter"]
SEVEN = ["Sun", "Moon", "Mars", "Mercury", "Jupiter", "Venus", "Saturn"]
EXALT = {"Sun": 0, "Moon": 1, "Mars": 9, "Mercury": 5, "Jupiter": 3, "Venus": 11, "Saturn": 6}
OWN = {"Sun": {4}, "Moon": {3}, "Mars": {0, 7}, "Mercury": {2, 5}, "Jupiter": {8, 11}, "Venus": {1, 6}, "Saturn": {9, 10}}
# Combustion orbs from the Sun in degrees; (direct, retrograde) where they differ.
COMBUST = {"Mars": (17, 17), "Mercury": (14, 12), "Jupiter": (11, 11), "Venus": (10, 8), "Saturn": (15, 15)}
MAHAPURUSHA = {"Mars": "Ruchaka", "Mercury": "Bhadra", "Jupiter": "Hamsa", "Venus": "Malavya", "Saturn": "Shasha"}
KENDRA = {1, 4, 7, 10}
TRIKONA = {1, 5, 9}
DUSTHANA = {6, 8, 12}
HOUSE_TOPIC = {1: "self", 2: "wealth, family", 3: "effort, siblings", 4: "home, mother", 5: "children, intellect", 6: "health, rivals",
               7: "marriage, partners", 8: "longevity, sudden events", 9: "fortune, father", 10: "career", 11: "gains", 12: "losses, foreign"}


def nice_date(iso: str) -> str:
    y, m, d = (int(x) for x in iso.split("-"))
    return f"{d} {['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} {y}"


def ordinal(n: int) -> str:
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def dignity(planet: str, sign: int) -> str | None:
    if planet in EXALT:
        if EXALT[planet] == sign:
            return "exalted"
        if (EXALT[planet] + 6) % 12 == sign:
            return "debilitated"
    if sign in OWN.get(planet, ()):
        return "own"
    return None


class Reading:
    """Everything the rules need, computed once from the chart's longitudes."""

    def __init__(self, lagna_lon: float, lons: dict[str, float], retro: dict[str, bool]):
        self.lagna_lon = lagna_lon
        self.lagna = int(lagna_lon // 30)
        self.lons = lons
        self.retro = retro
        self.sign = {p: int(l // 30) for p, l in lons.items()}

    def house(self, planet: str, from_sign: int | None = None) -> int:
        base = self.lagna if from_sign is None else from_sign
        return (self.sign[planet] - base) % 12 + 1

    def lord_of(self, house: int) -> str:
        return LORD[(self.lagna + house - 1) % 12]

    def houses_ruled(self, planet: str) -> list[int]:
        return [h for h in range(1, 13) if self.lord_of(h) == planet]

    def in_house(self, house: int) -> list[str]:
        return [p for p in self.lons if self.house(p) == house]

    def where(self, planet: str) -> str:
        d = dignity(planet, self.sign[planet])
        return f"{ordinal(self.house(planet))} house in {SIGNS[self.sign[planet]]}" + (f" ({d})" if d else "")


def _finding(group: str, tone: str, title: str, detail: str, meta: str | None = None, tag: str | None = None) -> dict:
    """One line of the chart check. `meta` is a short right-hand note (a date); `tag` a small label ("Softened")."""
    return {"group": group, "tone": tone, "title": title, "detail": detail, "meta": meta, "tag": tag}


def varga_table(lagna_lon: float, lons: dict[str, float]) -> dict:
    """Sign of the Lagna and every planet in each of the sixteen charts, with dignity marks."""
    rows = []
    for name, lon in [("Lagna", lagna_lon)] + list(lons.items()):
        cells = []
        for code, *_rest, fn in VARGAS:
            s = fn(lon)
            cells.append({"sign": s, "dignity": dignity(name, s) if name in SEVEN else None})
        rows.append({"name": name, "cells": cells})
    return {"charts": [{"code": c, "name": n, "use": u} for c, n, u, _ in VARGAS], "rows": rows}


def varga_strength(lons: dict[str, float]) -> dict[str, int]:
    """In how many of the sixteen charts each planet sits in its own or exaltation sign."""
    return {p: sum(1 for *_x, fn in VARGAS if dignity(p, fn(lons[p])) in ("own", "exalted")) for p in SEVEN}


def yogas(r: Reading) -> list[dict]:
    out = []
    moon = r.sign["Moon"]
    if r.house("Jupiter", moon) in KENDRA:
        h = r.house("Jupiter", moon)
        out.append(_finding("Yogas", "good", "Gajakesari yoga", "Jupiter is with the Moon." if h == 1 else f"Jupiter is in the {ordinal(h)} from the Moon."))
    if r.sign["Sun"] == r.sign["Mercury"]:
        out.append(_finding("Yogas", "good", "Budhaditya yoga", f"Sun and Mercury together in {SIGNS[r.sign['Sun']]} ({ordinal(r.house('Sun'))} house)."))
    if r.sign["Moon"] == r.sign["Mars"]:
        out.append(_finding("Yogas", "good", "Chandra-Mangala yoga", f"Moon and Mars together in the {ordinal(r.house('Moon'))} house."))
    for p, name in MAHAPURUSHA.items():
        if dignity(p, r.sign[p]) in ("own", "exalted") and r.house(p) in KENDRA:
            out.append(_finding("Yogas", "good", f"{name} yoga", f"{p} is {dignity(p, r.sign[p])} in the {ordinal(r.house(p))} house (a kendra)."))

    # Raja yoga: a kendra lord joined with, or exchanging signs with, a trikona lord.
    seen = set()
    for k in sorted(KENDRA):
        for t in sorted(TRIKONA):
            a, b = r.lord_of(k), r.lord_of(t)
            if a == b or frozenset((a, b)) in seen:
                continue
            together = r.sign[a] == r.sign[b]
            exchange = LORD[r.sign[a]] == b and LORD[r.sign[b]] == a
            if together or exchange:
                seen.add(frozenset((a, b)))
                how = f"together in the {ordinal(r.house(a))} house" if together else "exchanging signs"
                out.append(_finding("Yogas", "good", "Raja yoga", f"{a} ({ordinal(k)} lord) and {b} ({ordinal(t)} lord) {how}."))
    for p in SEVEN:
        ruled = set(r.houses_ruled(p))
        if ruled & {4, 7, 10} and ruled & {5, 9}:
            out.append(_finding("Yogas", "good", "Yogakaraka planet", f"{p} rules the {' and '.join(ordinal(h) for h in sorted(ruled))} houses; it sits in the {r.where(p)}."))

    # Viparita raja yogas: lords of 6, 8, 12 placed in 6, 8 or 12 (Harsha, Sarala, Vimala).
    for h, name in ((6, "Harsha"), (8, "Sarala"), (12, "Vimala")):
        lord = r.lord_of(h)
        if r.house(lord) in DUSTHANA:
            out.append(_finding("Yogas", "good", f"{name} yoga (Viparita raja)", f"{lord}, lord of the {ordinal(h)}, sits in the {ordinal(r.house(lord))} house."))

    # Sign exchanges (parivartana) between any two planets.
    for i, a in enumerate(SEVEN):
        for b in SEVEN[i + 1:]:
            if LORD[r.sign[a]] == b and LORD[r.sign[b]] == a:
                out.append(_finding("Yogas", "info", "Parivartana (sign exchange)", f"{a} in {SIGNS[r.sign[a]]} and {b} in {SIGNS[r.sign[b]]} swap signs."))

    # Kemadruma: no planet other than the Sun and the nodes in the 2nd or 12th from the Moon.
    neighbours = [p for p in SEVEN if p not in ("Sun", "Moon") and r.house(p, moon) in (2, 12)]
    if not neighbours:
        joined = [p for p in SEVEN if p not in ("Sun", "Moon") and r.sign[p] == moon]
        kendra_help = [p for p in SEVEN if p != "Moon" and r.house(p) in KENDRA and p != "Sun"]
        note = "Cancelled: " + ", ".join(joined or kendra_help) + (" with the Moon." if joined else " in kendras from the Lagna.") if (joined or kendra_help) else "No cancelling planet found."
        out.append(_finding("Doshas", "caution", "Kemadruma yoga", f"No planet in the 2nd or 12th from the Moon. {note}"))
    return out


def doshas(r: Reading, transit_signs: dict[str, int] | None) -> list[dict]:
    out = []
    mars_from = {"Lagna": r.house("Mars"), "Moon": r.house("Mars", r.sign["Moon"]), "Venus": r.house("Mars", r.sign["Venus"])}
    hits = [f"{ordinal(h)} from {k}" for k, h in mars_from.items() if h in (1, 2, 4, 7, 8, 12)]
    if hits:
        cancel = []
        if dignity("Mars", r.sign["Mars"]) in ("own", "exalted"):
            cancel.append(f"Mars is {dignity('Mars', r.sign['Mars'])}")
        if r.sign["Mars"] == r.sign["Jupiter"] or r.house("Mars", r.sign["Jupiter"]) in (5, 7, 9):
            cancel.append("Jupiter joins or aspects Mars")
        out.append(_finding("Doshas", "caution" if not cancel else "info", "Manglik (Kuja) dosha",
                            "Mars is " + ", ".join(hits) + "." + (" Softened: " + "; ".join(cancel) + "." if cancel else ""),
                            tag="Softened" if cancel else None))

    rahu = r.lons["Rahu"]
    sides = {((r.lons[p] - rahu) % 360) < 180 for p in SEVEN}
    if len(sides) == 1:
        kind = "Kaal Sarp" if sides == {True} else "Kaal Sarp (reverse, Kaal Amrit)"
        out.append(_finding("Doshas", "caution", f"{kind} yoga", "All seven planets sit on one side of the Rahu-Ketu axis."))

    for lum in ("Sun", "Moon"):
        node = next((n for n in ("Rahu", "Ketu") if r.sign[n] == r.sign[lum]), None)
        if node:
            out.append(_finding("Doshas", "caution", "Grahan dosha", f"{lum} is with {node} in the {ordinal(r.house(lum))} house."))
    if r.sign["Moon"] == r.sign["Saturn"]:
        out.append(_finding("Doshas", "caution", "Vish yoga", f"Moon and Saturn together in the {ordinal(r.house('Moon'))} house."))

    if transit_signs:
        sat = (transit_signs["Saturn"] - r.sign["Moon"]) % 12 + 1
        phase = {12: "rising (1st) phase", 1: "peak (2nd) phase", 2: "setting (3rd) phase"}.get(sat)
        if phase:
            out.append(_finding("Transits", "caution", "Sade Sati running", f"Saturn transits {SIGNS[transit_signs['Saturn']]}, the {ordinal(sat)} from the natal Moon: {phase}.", tag="Active"))
        elif sat in (4, 8):
            out.append(_finding("Transits", "caution", "Shani Dhaiya", f"Saturn transits the {ordinal(sat)} from the natal Moon ({'Kantaka' if sat == 4 else 'Ashtama'} Shani)."))
        jup = (transit_signs["Jupiter"] - r.sign["Moon"]) % 12 + 1
        good = jup in (2, 5, 7, 9, 11)
        out.append(_finding("Transits", "good" if good else "info", "Jupiter transit",
                            f"Jupiter in {SIGNS[transit_signs['Jupiter']]}, the {ordinal(jup)} from the Moon{' (favourable)' if good else ''}."))
        rh = (transit_signs["Rahu"] - r.sign["Moon"]) % 12 + 1
        out.append(_finding("Transits", "info", "Rahu-Ketu transit",
                            f"Rahu in {SIGNS[transit_signs['Rahu']]} ({ordinal(rh)} from Moon), Ketu in {SIGNS[(transit_signs['Rahu'] + 6) % 12]}."))
    return out


def planet_notes(r: Reading, d9_sign: dict[str, int]) -> list[dict]:
    out = []
    vargottama = [p for p in r.lons if d9_sign[p] == r.sign[p]]
    if int(r.lagna_lon * 9 // 30) % 12 == r.lagna:
        vargottama.insert(0, "Lagna")
    if vargottama:
        out.append(_finding("Planets", "good", "Vargottama", ", ".join(vargottama) + " in the same sign in D-1 and D-9: steady, reliable results."))

    for p in SEVEN:
        s = r.sign[p]
        d = dignity(p, s)
        if d == "exalted":
            out.append(_finding("Planets", "good", f"{p} exalted", f"In the {ordinal(r.house(p))} house ({SIGNS[s]})."))
        if d == "debilitated":
            reasons = []
            disp = LORD[s]
            ex_lord = LORD[EXALT[p]]
            for helper, label in ((disp, "its sign lord"), (ex_lord, "the lord of its exaltation sign")):
                if helper != p and (r.house(helper) in KENDRA or r.house(helper, r.sign["Moon"]) in KENDRA):
                    reasons.append(f"{helper} ({label}) is in a kendra")
            if dignity(p, d9_sign[p]) in ("own", "exalted"):
                reasons.append(f"it is {dignity(p, d9_sign[p])} in D-9")
            detail = f"In the {ordinal(r.house(p))} house ({SIGNS[s]})."
            detail += " Neecha Bhanga likely: " + "; ".join(sorted(set(reasons))) + "." if reasons else " No cancellation found."
            out.append(_finding("Planets", "good" if reasons else "caution", f"{p} debilitated", detail, tag="Cancelled" if reasons else None))

    sun = r.lons["Sun"]
    for p, (direct, retro) in COMBUST.items():
        gap = abs((r.lons[p] - sun + 180) % 360 - 180)
        if gap < (retro if r.retro.get(p) else direct):
            out.append(_finding("Planets", "caution", f"{p} combust", f"{gap:.1f}° from the Sun: its results are weakened."))

    moon_gap = (r.lons["Moon"] - sun) % 360
    if moon_gap < 12 or moon_gap > 348:
        out.append(_finding("Planets", "caution", "Born near Amavasya", f"Moon is {min(moon_gap, 360 - moon_gap):.1f}° from the Sun: a weak, dark Moon."))
    elif 168 < moon_gap < 192:
        out.append(_finding("Planets", "good", "Born near Purnima", "Full, bright Moon: strong for the mind and emotions."))

    retros = [p for p in ("Mars", "Mercury", "Jupiter", "Venus", "Saturn") if r.retro.get(p)]
    if retros:
        out.append(_finding("Planets", "info", "Retrograde", ", ".join(retros) + "."))
    return out


def dasha_notes(r: Reading, dasha: dict) -> list[dict]:
    cur = dasha.get("current")
    if not cur:
        return []
    antar = next((a for a in cur["antardashas"] if a["current"]), None)

    def describe(p: str) -> str:
        if p in ("Rahu", "Ketu"):
            disp = LORD[r.sign[p]]
            return f"{p} sits in the {r.where(p)}, acting like its sign lord {disp} ({r.where(disp)})"
        ruled = r.houses_ruled(p)
        topics = " and ".join(f"{ordinal(h)} ({HOUSE_TOPIC[h]})" for h in ruled)
        return f"{p} rules the {topics}, and sits in the {r.where(p)}"

    out = [_finding("Running dasha", "info", f"{cur['lord']} mahadasha", f"{describe(cur['lord'])}.", meta=f"Until {nice_date(cur['end'])}")]
    if antar and antar["lord"] != cur["lord"]:
        rel = (r.sign[antar["lord"]] - r.sign[cur["lord"]]) % 12 + 1
        tone = "caution" if rel in (6, 8, 12) else "info"
        out.append(_finding("Running dasha", tone, f"{antar['lord']} bhukti", f"{describe(antar['lord'])}. It is {ordinal(rel)} from the dasha lord.",
                            meta=f"Active · Until {nice_date(antar['end'])}"))
    return out


def topics(r: Reading, varga_signs: dict[str, dict[str, int]]) -> list[dict]:
    def house_line(h: int) -> str:
        lord = r.lord_of(h)
        occ = [p for p in r.in_house(h)]
        return f"{ordinal(h)} house {SIGNS[(r.lagna + h - 1) % 12]}; lord {lord} in the {r.where(lord)}" + (f"; planets in it: {', '.join(occ)}" if occ else "")

    def varga_line(code: str, house: int) -> str:
        signs = varga_signs[code]
        lag = signs["Lagna"]
        target = (lag + house - 1) % 12
        lord = LORD[target]
        occ = [p for p, s in signs.items() if p != "Lagna" and s == target]
        return (f"{code} lagna {SIGNS[lag]}; its {ordinal(house)} lord {lord} in {SIGNS[signs[lord]]}"
                + (f" ({dignity(lord, signs[lord])})" if dignity(lord, signs[lord]) else "") + (f"; in that house: {', '.join(occ)}" if occ else ""))

    def hora_line() -> str:
        sun_h = [p for p in SEVEN if varga_signs["D2"][p] == 4]
        moon_h = [p for p in SEVEN if varga_signs["D2"][p] == 3]
        return f"D-2: Sun's hora {', '.join(sun_h) or 'none'}; Moon's hora {', '.join(moon_h) or 'none'}"

    venus = dignity("Venus", r.sign["Venus"])
    return [
        _finding("Topics", "info", "Career", f"{house_line(10)}. {varga_line('D10', 10)}."),
        _finding("Topics", "info", "Marriage", f"{house_line(7)}. Venus {venus or 'neutral'} in D-1. {varga_line('D9', 7)}."),
        _finding("Topics", "info", "Wealth", f"{house_line(2)}. {house_line(11)}. {hora_line()}."),
        _finding("Topics", "info", "Children", f"{house_line(5)}. Jupiter in the {r.where('Jupiter')}. {varga_line('D7', 5)}."),
    ]


def read(lagna_lon: float, points: list[dict], dasha: dict, transit_signs: dict[str, int] | None, time_known: bool) -> dict:
    lons = {p["name"]: p["longitude"] for p in points if p["name"] != "Lagna"}
    retro = {p["name"]: p["retro"] for p in points}
    r = Reading(lagna_lon, lons, retro)
    varga_signs = {code: {"Lagna": fn(lagna_lon), **{p: fn(l) for p, l in lons.items()}} for code, *_x, fn in VARGAS}
    findings = yogas(r) + doshas(r, transit_signs) + planet_notes(r, varga_signs["D9"]) + dasha_notes(r, dasha) + topics(r, varga_signs)
    strength = varga_strength(lons)
    best = sorted((p for p in SEVEN if strength[p] >= 3), key=lambda p: -strength[p])
    if best:
        findings.append(_finding("Planets", "good", "Strong across vargas",
                                 "Own or exalted in this many of the 16 charts: " + ", ".join(f"{p} {strength[p]}" for p in best) + "."))
    caveat = None if time_known else "Birth time not given: houses, Lagna-based yogas and the higher vargas (D-10 and up) are not reliable."
    return {"findings": findings, "varga_strength": strength, "vargas": varga_table(lagna_lon, lons), "caveat": caveat}
