from datetime import datetime, timezone

import ephem

from app import jyotish, places


def test_places_match_free_text():
    assert places.find("Andheri, Mumbai, Maharashtra")[0] == "Mumbai"
    assert places.find("Bombay")[0] == "Mumbai"
    assert places.find("bangalore karnataka")[0] == "Bengaluru"
    assert places.find("19.07, 72.88")[1:3] == (19.07, 72.88)
    assert places.find("Nowhereville") is None
    assert places.find(None) is None


def test_ascendant_meets_sun_at_sunrise():
    o = ephem.Observer()
    o.lat, o.lon, o.date, o.pressure, o.horizon = "28.6139", "77.2090", "2026/03/01", 0, "0"
    rise = o.next_rising(ephem.Sun(), use_center=True).datetime()
    diff = (jyotish._ascendant(rise, 28.6139, 77.2090) - jyotish._tropical(ephem.Sun, ephem.Date(rise)) + 180) % 360 - 180
    assert abs(diff) < 0.05


def test_navamsa_rules():
    assert jyotish.navamsa(0.0) == 0          # first pada of Mesha -> Mesha
    assert jyotish.navamsa(30.0) == 9         # Vrishabha starts from Makara
    assert jyotish.navamsa(60.0) == 6         # Mithuna starts from Tula
    assert jyotish.navamsa(90.0) == 3         # Karka starts from Karka
    assert jyotish.navamsa(359.9) == 11       # last pada of Meena -> Meena


def test_chart_shape_and_dasha():
    c = jyotish.chart("1990-05-15", "06:30", "Pune", now=datetime(2026, 11, 4, tzinfo=timezone.utc))
    assert c["place_found"] and c["time_known"] and not c["notes"]
    assert [p["abbr"] for p in c["points"]] == ["As", "Su", "Mo", "Ma", "Me", "Ju", "Ve", "Sa", "Ra", "Ke"]
    assert sum(len(cell["planets"]) for cell in c["d1"]["cells"]) == 9
    ra, ke = c["points"][8]["longitude"], c["points"][9]["longitude"]
    assert abs((ra - ke) % 360 - 180) < 1e-6
    d = c["dasha"]
    assert d["mahadashas"][0]["lord"] == d["balance_lord"]
    assert d["current"] and sum(a["current"] for a in d["current"]["antardashas"]) == 1


def test_unknown_time_and_place_are_flagged():
    c = jyotish.chart("1985-01-01", None, "Atlantis")
    assert not c["time_known"] and not c["place_found"] and len(c["notes"]) == 2


def test_kundli_details_and_numerology():
    from datetime import date
    from app import kundli_numerology as kn

    k = jyotish.chart("1996-08-14", "06:45", "Mumbai")["kundli"]
    # a new-moon birth on a Wednesday, Moon in Ashlesha 3 (Karka)
    assert k["tithi"] == "Amavasya" and k["vara"].startswith("Budhavara") and k["rashi"] == "Karka"
    assert (k["nakshatra"], k["pada"], k["namakshar_pada"]) == ("Ashlesha", 3, "De")
    assert (k["gana"], k["nadi"], k["yoni"]) == ("Rakshasa", "Antya", "Cat")

    n = kn.numerology("1996-08-14", "Ananya", date(2026, 11, 4))
    assert (n["moolank"], n["bhagyank"], n["life_path"]) == (5, 2, 2)
    assert n["name"]["total"] == 14 and n["name"]["number"] == 5 and n["name"]["with_moolank"] == "same"
    assert n["lo_shu"]["missing"] == [2, 3, 5, 7] and n["lucky"]["gem"].startswith("Emerald")
    assert kn.numerology("1990-01-29", "", date(2026, 1, 1))["name"] is None  # no name, no name number


def test_four_level_dasha_and_all_vargas():
    c = jyotish.chart("1996-08-14", "06:45", "Mumbai", now=datetime(2026, 11, 5, tzinfo=timezone.utc))
    chain = c["dasha"]["running"]
    assert [r["level"] for r in chain] == ["Mahadasha", "Antardasha", "Pratyantar", "Sookshma"]
    assert [r["lord"] for r in chain[:2]] == ["Venus", "Mercury"] and chain[1]["start"] == "2026-03-08"
    # each level sits inside the one above it, and the sub-periods tile the parent exactly
    for outer, inner in zip(chain, chain[1:]):
        assert outer["start"] <= inner["start"] and inner["end"] <= outer["end"]
    cur = c["dasha"]["current"]
    assert cur["pratyantardashas"][0]["start"] == chain[1]["start"] and cur["pratyantardashas"][-1]["end"] == chain[1]["end"]
    assert sum(p["current"] for p in cur["sookshmadashas"]) == 1
    assert list(c["vargas"])[:4] == ["D1", "D2", "D3", "D4"] and c["vargas"]["D9"]["cells"] == c["d9"]["cells"]


SWISS_REFERENCE = [  # Swiss Ephemeris 2.10 (Lahiri, sidereal, Moshier), the engine behind JHora; place coordinates as in places.py
    ("1994-08-14", "06:45", "Mumbai", {"Sun": 117.2586, "Moon": 204.679, "Mars": 64.408, "Saturn": 316.6031, "Lagna": 122.3466}),
    ("1944-06-07", "19:02", "Varanasi", {"Sun": 53.5312, "Moon": 242.8226, "Mars": 106.1869, "Saturn": 65.2656, "Lagna": 224.6624}),
    ("2010-01-01", "00:30", "Chennai", {"Sun": 256.2376, "Moon": 76.1135, "Mars": 114.8481, "Saturn": 160.5004, "Lagna": 171.4084}),
]


def test_chart_matches_swiss_ephemeris_and_kundli_page_agrees():
    """Planets within 0.1 arc-minute and the Lagna within 0.25 of Swiss Ephemeris (1944 is on wartime +06:30), and the
    customer's Kundli page reports the same Moon sign, nakshatra and pada as the astrologer's chart."""
    from app import astro_tools
    for d, t, place, ref in SWISS_REFERENCE:
        ch = jyotish.chart(d, t, place)
        got = {p["name"]: p["longitude"] for p in ch["points"]}
        for name, want in ref.items():
            off = abs((got[name] - want + 180) % 360 - 180) * 60
            assert off < (0.25 if name == "Lagna" else 0.1), (d, name, got[name], want)
        basic = astro_tools.birth_chart(d, t)
        moon = next(p for p in ch["points"] if p["name"] == "Moon")
        assert (basic["moon_rashi"], basic["nakshatra"], basic["pada"]) == (astro_tools.RASHIS[moon["sign"]], moon["nakshatra"], moon["pada"]), d
