from app import insights, vargas as V

SIGNS = insights.SIGNS


def test_varga_rules_at_sign_edges():
    # 0°12' Mesha: every chart starts from Mesha except the Hora (Sun = Simha) and D-24 (odd signs from Simha).
    early = {code: fn(0.2) for code, _n, _u, fn in V.VARGAS}
    assert early == {"D1": 0, "D2": 4, "D3": 0, "D4": 0, "D7": 0, "D9": 0, "D10": 0, "D12": 0, "D16": 0, "D20": 0,
                     "D24": 4, "D27": 0, "D30": 0, "D40": 0, "D45": 0, "D60": 0}
    # 29°54' Vrishabha (an even, fixed sign)
    late = {code: fn(59.9) for code, _n, _u, fn in V.VARGAS}
    assert late["D2"] == 4 and late["D3"] == 9 and late["D4"] == 10 and late["D7"] == 1
    assert late["D9"] == 5 and late["D10"] == 6 and late["D12"] == 0 and late["D16"] == 7
    assert late["D30"] == 7 and late["D60"] == 0 and late["D40"] == 9


def _points(lagna, **signs_deg):
    """Build chart points from {planet: (sign, degree)}; unspecified planets are parked out of the way."""
    out = [{"name": "Lagna", "longitude": lagna, "retro": False}]
    for name, (sign, deg) in signs_deg.items():
        out.append({"name": name, "longitude": sign * 30 + deg, "retro": False})
    return out


BASE = dict(Sun=(0, 10), Moon=(3, 10), Mars=(5, 10), Mercury=(1, 10), Jupiter=(9, 10), Venus=(1, 20), Saturn=(10, 10),
            Rahu=(2, 10), Ketu=(8, 10))


def _titles(lagna, **over):
    planets = {**BASE, **over}
    res = insights.read(lagna, _points(lagna, **planets), {"current": None}, {"Saturn": 3, "Jupiter": 3, "Rahu": 2}, True)
    return {f["title"] for f in res["findings"]}, res


def test_gajakesari_and_mahapurusha():
    titles, _ = _titles(5.0, Moon=(3, 10), Jupiter=(3, 5))  # Jupiter exalted with the Moon in Karka, 4th from Mesha lagna
    assert "Gajakesari yoga" in titles and "Hamsa yoga" in titles


def test_manglik_and_sade_sati():
    titles, _ = _titles(5.0, Mars=(6, 10))  # Mars 7th from a Mesha lagna; Saturn transiting the Moon's own sign
    assert "Manglik (Kuja) dosha" in titles and "Sade Sati running" in titles


def test_kaal_sarp_needs_every_planet_on_one_side():
    one_side = dict(Sun=(0, 20), Moon=(1, 5), Mars=(1, 20), Mercury=(2, 1), Jupiter=(3, 3), Venus=(4, 4), Saturn=(5, 5),
                    Rahu=(0, 10), Ketu=(6, 10))
    titles, _ = _titles(5.0, **one_side)
    assert "Kaal Sarp yoga" in titles
    titles, _ = _titles(5.0, **{**one_side, "Saturn": (8, 1)})
    assert "Kaal Sarp yoga" not in titles


def test_debilitation_cancelled_by_sign_lord_in_kendra():
    # Sun debilitated in Tula (7th from Mesha); Venus, lord of Tula, in Karka = 4th house kendra
    titles, res = _titles(5.0, Sun=(6, 10), Mercury=(6, 20), Venus=(3, 20))
    sun = next(f for f in res["findings"] if f["title"] == "Sun debilitated")
    assert "Neecha Bhanga likely" in sun["detail"] and sun["tone"] == "good"


def test_varga_table_has_sixteen_columns():
    _, res = _titles(5.0)
    assert len(res["vargas"]["charts"]) == 16
    assert all(len(row["cells"]) == 16 for row in res["vargas"]["rows"])


def test_birth_details_reach_astrologer_while_a_call_connects():
    """A voice call sits in "connecting" until both microphones join; the astrologer must still see birth details."""
    from types import SimpleNamespace as NS
    from app.schemas import consultation_out

    cust = NS(id=7, name="Ananya", gender="female", birth_date="1996-08-14", birth_time="06:45", birth_place="Mumbai")
    base = dict(id=1, kind="call", rate_paise=2500, requested_at=None, started_at=None, ended_at=None, end_reason="",
                billed_minutes=0, billed_seconds=0, amount_paise=0, refunded=False, customer_id=7, customer=cust, profile=None,
                astrologer=NS(id=2, display_name="Arjun", photo_url=""), topic=None, free_minutes=0, spend_limit_paise=None,
                remedies="", astrologer_share_paise=0)
    astro = NS(id=99, role="astrologer")
    for status, shown in (("requested", True), ("connecting", True), ("active", True), ("ended", False), ("missed", False)):
        out = consultation_out(NS(**base, status=status), astro)
        assert ("birth_date" in out["customer"]) is shown, status
