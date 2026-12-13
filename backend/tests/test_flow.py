"""End-to-end: OTP login -> recharge -> chat consultation -> billing -> review -> admin refund -> payout."""
import os
import tempfile
from datetime import date, datetime, timedelta

_db = tempfile.NamedTemporaryFile(suffix=".db", delete=False).name
os.environ["DATABASE_URL"] = f"sqlite:///{_db}"
os.environ["APP_ENV"] = "development"
os.environ["DEMO_ENABLED"] = "true"
os.environ["MOCK_CALLS_ENABLED"] = "true"
os.environ["UPLOADS_DIR"] = tempfile.mkdtemp()
os.environ["PUSH_ENABLED"] = "false"  # never contact Expo from tests; the push test switches its sender out

import pytest  # noqa: E402
from fastapi import HTTPException  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.db import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Consultation, User  # noqa: E402
from app.security import create_token, hash_password, limiter  # noqa: E402
from app.crypto import _totp_at, TOTP_STEP  # noqa: E402
from app.models import Astrologer, Message  # noqa: E402
from app.services import redact_contacts  # noqa: E402
import time  # noqa: E402
from app.services import expire_and_cutoff  # noqa: E402


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        # The older flows test plain per-minute billing; the welcome offer has its own test.
        from app.services import set_setting
        with SessionLocal() as db:
            set_setting(db, "free_first_minutes", 0)
            db.commit()
        yield c


ASTRO_SIGNUP = {"experience_years": 4, "skills": ["Tarot"], "languages": ["Hindi"],
                "bio": "Tarot reader helping clients with career and relationship questions."}


def login(client, contact, role="customer", name="", **extra):
    # Many sign-ins from one test address; the per-address code limits have their own test.
    limiter.reset("otp-ip:testclient")
    limiter.reset("verify-ip:testclient")
    r = client.post("/api/auth/request-otp", json={"contact": contact})
    assert r.status_code == 200, r.text
    code = r.json()["dev_code"]
    r = client.post("/api/auth/verify-otp", json={"contact": contact, "code": code, "role": role, "name": name, "accept_terms": True, **extra})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


def admin_headers(client):
    # The suite signs the admin in many times from one address; keep the brute-force limiter out of the way.
    limiter.reset("login-ip:testclient")
    limiter.reset("login-acct:admin@astropower24.local")
    r = client.post("/api/auth/admin-login", json={"email": "admin@astropower24.local", "password": "admin12345"})
    assert r.status_code == 200, r.text
    headers = {"Authorization": f"Bearer {r.json()['token']}"}
    # Money, access and identity actions ask for the password again (step-up); the suite confirms it up front.
    limiter.reset("reauth-acct:1")
    assert client.post("/api/admin/reauth", headers=headers, json={"password": "admin12345"}).status_code == 200
    return headers


def backdate(cid, seconds):
    with SessionLocal() as db:
        c = db.get(Consultation, cid)
        c.started_at -= timedelta(seconds=seconds)
        db.commit()


def test_otp_rejects_wrong_code(client):
    client.post("/api/auth/request-otp", json={"contact": "9876500000"})
    r = client.post("/api/auth/verify-otp", json={"contact": "9876500000", "code": "000000"})
    assert r.status_code == 400


def test_full_consultation_flow(client):
    cust = login(client, "9876543210", name="Ravi")
    # birth details are required before consulting
    r = client.patch("/api/me", headers=cust, json={"birth_date": "1990-01-02", "birth_time": "10:30", "birth_place": "Delhi"})
    assert r.status_code == 200

    astros = client.get("/api/astrologers?online=true").json()
    assert astros and all(a["is_online"] for a in astros)
    arjun = next(a for a in astros if a["display_name"].startswith("Acharya Arjun"))
    assert arjun["chat_rate_paise"] == 2000

    # empty wallet -> 402
    r = client.post("/api/consultations", headers=cust, json={"astrologer_id": arjun["id"]})
    assert r.status_code == 402

    # mock recharge Rs 150
    order = client.post("/api/wallet/recharge", headers=cust, json={"amount_paise": 15000}).json()
    assert order["mock"] and order["payable_paise"] == 17700  # + 18% GST
    r = client.post("/api/wallet/verify", headers=cust, json={
        "razorpay_order_id": order["order_id"], "razorpay_payment_id": "pay_x", "razorpay_signature": "x"})
    assert r.json()["balance_paise"] == 15000
    # replaying verification must not double-credit
    client.post("/api/wallet/verify", headers=cust, json={
        "razorpay_order_id": order["order_id"], "razorpay_payment_id": "pay_x", "razorpay_signature": "x"})
    assert client.get("/api/wallet", headers=cust).json()["balance_paise"] == 15000

    c = client.post("/api/consultations", headers=cust, json={"astrologer_id": arjun["id"]}).json()
    assert c["status"] == "requested"

    # astrologer (seeded phone) accepts; the demo seed gives them a history, so earnings are checked as a difference
    astro = login(client, "+919000000001", role="astrologer")
    earned_before = client.get("/api/panel/earnings", headers=astro).json()["earnings_paise"]
    incoming = client.get("/api/panel/requests", headers=astro).json()
    assert [i["id"] for i in incoming] == [c["id"]]
    assert incoming[0]["customer"]["birth_place"] == "Delhi"
    chart = client.get(f"/api/consultations/{c['id']}/chart", headers=astro).json()
    assert chart["place_found"] and len(chart["d1"]["cells"]) == 12 and len(chart["points"]) == 10
    # the Kundli is for the astrologer only: the customer and admins are refused
    assert client.get(f"/api/consultations/{c['id']}/chart", headers=cust).status_code == 403
    assert client.get(f"/api/consultations/{c['id']}/chart", headers=admin_headers(client)).status_code == 403
    r = client.post(f"/api/consultations/{c['id']}/accept", headers=astro)
    assert r.json()["status"] == "active"

    # astrologer now shows busy and can't take a second customer
    assert client.get(f"/api/astrologers/{arjun['id']}").json()["is_busy"]

    r = client.post(f"/api/consultations/{c['id']}/messages", headers=cust, json={"body": "Career guidance please."})
    assert r.status_code == 200
    with client.websocket_connect(f"/api/consultations/{c['id']}/ws?token={astro['Authorization'][7:]}") as ws:
        ws.send_json({"type": "message", "body": "Please confirm birth details."})
        assert ws.receive_json()["message"]["body"] == "Please confirm birth details."
    msgs = client.get(f"/api/consultations/{c['id']}/messages", headers=cust).json()
    assert [m["body"] for m in msgs if m["sender_id"]] == ["Career guidance please.", "Please confirm birth details."]

    # 2 min 10 s elapsed -> 3 started minutes -> Rs 60
    backdate(c["id"], 130)
    ended = client.post(f"/api/consultations/{c['id']}/end", headers=cust).json()
    assert ended["status"] == "ended" and ended["billed_minutes"] == 3 and ended["amount_paise"] == 6000
    # once the session is over the astrologer no longer sees the customer's chart
    assert client.get(f"/api/consultations/{c['id']}/chart", headers=astro).status_code == 403
    assert client.get("/api/wallet", headers=cust).json()["balance_paise"] == 9000

    earn = client.get("/api/panel/earnings", headers=astro).json()
    assert earn["earnings_paise"] - earned_before == 3600  # 60% of Rs 60

    assert client.post(f"/api/consultations/{c['id']}/review", headers=cust, json={"rating": 5, "comment": "Great"}).status_code == 200
    assert client.post(f"/api/consultations/{c['id']}/review", headers=cust, json={"rating": 5}).status_code == 409
    # the astrologer sees who wrote it and which session it came from; a customer cannot read that list
    mine = client.get("/api/panel/reviews", headers=astro).json()
    top = mine["reviews"][0]
    assert top["consultation_id"] == c["id"] and top["rating"] == 5 and top["comment"] == "Great" and top["customer_name"]
    assert mine["summary"]["count"] >= 1 and sum(mine["summary"]["by_stars"].values()) == mine["summary"]["count"]
    assert client.get("/api/panel/reviews", headers=cust).status_code == 403
    # The public profile shows this week's completed sessions and which channel each review came through.
    profile = client.get(f"/api/astrologers/{c['astrologer']['id']}").json()
    assert profile["week_consultations"] >= 1
    assert profile["total_consultations"] >= 1 and profile["chat_minutes"] >= 1 and profile["call_minutes"] == 0
    listed = next(x for x in client.get("/api/astrologers").json() if x["id"] == c["astrologer"]["id"])
    assert listed["total_consultations"] == profile["total_consultations"]
    reviews = client.get(f"/api/astrologers/{c['astrologer']['id']}/reviews").json()
    assert reviews[0]["via"] == "chat" and reviews[0]["comment"] == "Great"

    # admin refunds; customer gets money back and astrologer share is reversed
    adm = admin_headers(client)
    assert client.post(f"/api/admin/consultations/{c['id']}/refund", headers=adm, json={"note": "test"}).status_code == 200
    assert client.get("/api/wallet", headers=cust).json()["balance_paise"] == 15000
    assert client.get("/api/panel/earnings", headers=astro).json()["earnings_paise"] == earned_before
    assert client.post(f"/api/admin/consultations/{c['id']}/refund", headers=adm, json={}).status_code == 400


def test_wallet_cutoff_ends_session(client):
    cust = login(client, "9876543211", name="Sita")
    client.patch("/api/me", headers=cust, json={"birth_place": "Delhi", "birth_date": "1992-03-04"})
    adm = admin_headers(client)
    uid = client.get("/api/me", headers=cust).json()["id"]
    client.post(f"/api/admin/users/{uid}/wallet-adjust", headers=adm, json={"amount_paise": 12500, "reason": "test"})

    meera = next(a for a in client.get("/api/astrologers?q=Meera").json())
    c = client.post("/api/consultations", headers=cust, json={"astrologer_id": meera["id"], "kind": "call"})
    assert c.status_code == 402  # Rs 125 < 5 min x Rs 30 call rate
    c = client.post("/api/consultations", headers=cust, json={"astrologer_id": meera["id"], "kind": "chat"}).json()
    astro = login(client, "+919000000002", role="astrologer")
    client.post(f"/api/consultations/{c['id']}/accept", headers=astro)
    client.post(f"/api/consultations/{c['id']}/messages", headers=astro, json={"body": "Namaste, let's begin."})

    backdate(c["id"], 5 * 60)  # Rs 125 at Rs 25/min allows exactly 5 minutes
    with SessionLocal() as db:
        expire_and_cutoff(db)
    got = client.get(f"/api/consultations/{c['id']}", headers=cust).json()
    assert got["status"] == "ended" and got["end_reason"] == "wallet balance exhausted"
    assert got["amount_paise"] == 12500
    assert client.get("/api/wallet", headers=cust).json()["balance_paise"] == 0


def test_astrologer_onboarding_and_payout(client):
    astro = login(client, "9123456780", role="astrologer", name="New Expert", **ASTRO_SIGNUP)
    me = client.get("/api/me", headers=astro).json()
    assert me["astrologer_status"] == "pending"
    assert client.post("/api/panel/online", headers=astro, json={"online": True}).status_code == 403
    r = client.put("/api/panel/profile", headers=astro, json={
        "display_name": "Jyotish Neha", "skills": ["Tarot"], "languages": ["Hindi"], "experience_years": 4,
        "chat_rate_paise": 1800, "call_rate_paise": 2200, "kyc_id_type": "PAN", "kyc_id_number": "ABCDE1234F",
        "bank_account": "123", "bank_ifsc": "SBIN0000001"})
    assert r.status_code == 200
    r = client.post("/api/panel/kyc-document", headers=astro, files={"file": ("id.png", b"\x89PNG\r\n\x1a\n data", "image/png")})
    assert r.status_code == 200

    adm = admin_headers(client)
    pending = client.get("/api/admin/astrologers?status=pending", headers=adm).json()
    neha = next(a for a in pending if a["display_name"] == "Jyotish Neha")
    assert neha["has_kyc_document"]
    client.post(f"/api/admin/astrologers/{neha['id']}/status", headers=adm, json={"status": "approved"})
    assert client.post("/api/panel/online", headers=astro, json={"online": True}).json()["is_online"]
    assert any(a["id"] == neha["id"] for a in client.get("/api/astrologers").json())

    # nothing earned yet -> payout refused
    assert client.post("/api/panel/payouts", headers=astro, json={"amount_paise": 10000}).status_code == 400

    # customers can't use admin endpoints
    cust = login(client, "9876543212")
    assert client.get("/api/admin/stats", headers=cust).status_code == 403
    stats = client.get("/api/admin/stats", headers=adm).json()
    assert stats["astrologers_approved"] >= 7


def test_sms_spend_on_dashboard(client, monkeypatch):
    adm = admin_headers(client)
    before = client.get("/api/admin/stats", headers=adm).json()
    # Codes shown on screen (demo mode) are not counted as texts.
    limiter.reset("otp-ip:testclient")
    client.post("/api/auth/request-otp", json={"contact": "9811100901"})
    after = client.get("/api/admin/stats", headers=adm).json()
    assert after["sms_today"] == before["sms_today"]

    # A real text is counted at the configured per-OTP rate.
    client.put("/api/admin/settings", headers=adm, json={"sms_cost_paise": 30})
    assert client.put("/api/admin/settings", headers=adm, json={"sms_cost_paise": -1}).status_code == 400
    monkeypatch.setattr("app.routers.auth.sms_configured", lambda: True)
    monkeypatch.setattr("app.routers.auth.send_sms_otp", lambda phone, code: None)
    for n in range(2):
        limiter.reset("otp-ip:testclient")
        assert client.post("/api/auth/request-otp", json={"contact": f"981110090{n + 2}"}).status_code == 200
    after = client.get("/api/admin/stats", headers=adm).json()
    assert after["sms_today"] == before["sms_today"] + 2
    assert after["sms_today_cost_paise"] == before["sms_today_cost_paise"] + 60
    assert after["sms_month"] >= after["sms_today"]

    # A failed send is not billed.
    def boom(phone, code):
        raise HTTPException(503, "down")
    monkeypatch.setattr("app.routers.auth.send_sms_otp", boom)
    limiter.reset("otp-ip:testclient")
    assert client.post("/api/auth/request-otp", json={"contact": "9811100905"}).status_code == 503
    assert client.get("/api/admin/stats", headers=adm).json()["sms_today"] == before["sms_today"] + 2


def test_logout_takes_astrologer_offline(client):
    astro = login(client, "9000000001", role="astrologer")
    assert client.post("/api/panel/online", headers=astro, json={"online": True}).json()["is_online"]
    assert client.get("/api/astrologers/1").json()["is_online"]
    assert client.post("/api/auth/logout", headers=astro).status_code == 200
    assert not client.get("/api/astrologers/1").json()["is_online"]
    assert client.post("/api/auth/logout").status_code == 401


def test_logout_all_takes_astrologer_offline_before_revoking_token(client):
    astro = login(client, "9000000001", role="astrologer")
    client.post("/api/panel/online", headers=astro, json={"online": True}).raise_for_status()
    assert client.post("/api/auth/logout-all", headers=astro).status_code == 200
    assert not client.get("/api/astrologers/1").json()["is_online"]
    assert client.get("/api/me", headers=astro).status_code == 401


def test_missed_request(client):
    cust = login(client, "9876543213", name="Om")
    client.patch("/api/me", headers=cust, json={"birth_place": "Delhi", "birth_date": "1985-05-05"})
    adm = admin_headers(client)
    uid = client.get("/api/me", headers=cust).json()["id"]
    client.post(f"/api/admin/users/{uid}/wallet-adjust", headers=adm, json={"amount_paise": 50000, "reason": "test credit"})
    guru = client.get("/api/astrologers?q=Guru").json()[0]
    c = client.post("/api/consultations", headers=cust, json={"astrologer_id": guru["id"]}).json()
    with SessionLocal() as db:
        row = db.get(Consultation, c["id"])
        row.requested_at -= timedelta(seconds=120)
        db.commit()
        expire_and_cutoff(db)
    assert client.get(f"/api/consultations/{c['id']}", headers=cust).json()["status"] == "missed"
    assert client.get("/api/wallet", headers=cust).json()["balance_paise"] == 50000


def test_register_and_quick_login(client):
    # Sign-in refuses unknown numbers; register refuses known ones.
    assert client.post("/api/auth/request-otp", json={"contact": "9811100000", "purpose": "login"}).status_code == 404
    assert client.post("/api/auth/request-otp", json={"contact": "9999999999", "purpose": "register"}).status_code == 400

    r = client.post("/api/auth/request-otp", json={"contact": "9811100000", "purpose": "register"})
    code = r.json()["dev_code"]
    r = client.post("/api/auth/verify-otp", json={
        "contact": "9811100000", "code": code, "role": "astrologer", "name": "Devi Rao",
        "experience_years": 7, "skills": ["Tarot", "Bogus"], "languages": ["Tamil"],
        "bio": "Tarot reader focused on relationships and career clarity.", "accept_terms": True})
    assert r.status_code == 200, r.text
    h = {"Authorization": f"Bearer {r.json()['token']}"}
    me = client.get("/api/panel/profile", headers=h).json()
    assert me["status"] == "pending" and me["experience_years"] == 7
    assert me["skills"] == ["Tarot"] and me["languages"] == ["Tamil"]

    accounts = {a["who"] for a in client.get("/api/auth/demo-accounts").json()}
    assert accounts == {"customer", "astrologer", "admin"}
    for who in accounts:
        r = client.post("/api/auth/demo-login", json={"who": who})
        assert r.status_code == 200 and r.json()["user"]["role"] == who


def test_astrologer_signup_requires_every_detail(client):
    code = client.post("/api/auth/request-otp", json={"contact": "9811100099", "purpose": "register"}).json()["dev_code"]
    r = client.post("/api/auth/verify-otp", json={"contact": "9811100099", "code": code, "role": "astrologer", "name": "Ravi", "accept_terms": True})
    assert r.status_code == 400
    for part in ("years of experience", "speciality", "language", "about you"):
        assert part in r.json()["detail"]
    # the code is still valid, so the form can be fixed and resent
    r = client.post("/api/auth/verify-otp", json={"contact": "9811100099", "code": code, "role": "astrologer", "name": "Ravi",
                                                  "accept_terms": True, **ASTRO_SIGNUP})
    assert r.status_code == 200, r.text


def test_admin_settings_details_and_password(client):
    adm = admin_headers(client)
    # settings are type-checked and range-checked
    assert client.put("/api/admin/settings", headers=adm, json={"commission_percent": 120}).status_code == 400
    s = client.put("/api/admin/settings", headers=adm, json={"support_email": "help@example.com", "min_payout_paise": "50000"}).json()
    assert s["support_email"] == "help@example.com" and s["min_payout_paise"] == 50000
    assert client.get("/api/app-info").json()["support_email"] == "help@example.com"

    # pausing astrologer sign-ups blocks new registrations
    client.put("/api/admin/settings", headers=adm, json={"astrologer_signup_open": False})
    code = client.post("/api/auth/request-otp", json={"contact": "9811100777"}).json()["dev_code"]
    r = client.post("/api/auth/verify-otp", json={"contact": "9811100777", "code": code, "role": "astrologer", "name": "Late", "accept_terms": True, **ASTRO_SIGNUP})
    assert r.status_code == 403
    client.put("/api/admin/settings", headers=adm, json={"astrologer_signup_open": True, "min_payout_paise": 10000})

    # detail screens
    users = client.get("/api/admin/users", headers=adm).json()
    detail = client.get(f"/api/admin/users/{users[0]['id']}", headers=adm).json()
    assert "transactions" in detail and "sessions" in detail
    astro = client.get("/api/admin/astrologers/1", headers=adm).json()
    assert astro["display_name"] and "sessions" in astro and "payouts" in astro
    log = client.get("/api/admin/audit", headers=adm).json()
    assert log and log[0]["actor"]

    # password change: policy enforced, old tokens revoked, a fresh token is returned
    assert client.post("/api/admin/password", headers=adm, json={"current": "wrong", "new": "newpass123"}).status_code == 400
    assert client.post("/api/admin/password", headers=adm, json={"current": "admin12345", "new": "short1"}).status_code == 400
    assert client.post("/api/admin/password", headers=adm, json={"current": "admin12345", "new": "onlyletters"}).status_code == 400
    r = client.post("/api/admin/password", headers=adm, json={"current": "admin12345", "new": "newpass123"})
    assert r.status_code == 200
    assert client.get("/api/admin/stats", headers=adm).status_code == 401  # old session is dead
    fresh = {"Authorization": f"Bearer {r.json()['token']}"}
    assert client.get("/api/admin/stats", headers=fresh).status_code == 200
    assert client.post("/api/auth/admin-login", json={"email": "admin@astropower24.local", "password": "newpass123"}).status_code == 200
    with SessionLocal() as db:  # put the demo password back for the remaining tests
        db.query(User).filter_by(email="admin@astropower24.local").first().password_hash = hash_password("admin12345")
        db.commit()


def test_security_layer(client):
    # browser hardening headers and no caching of API responses
    r = client.get("/api/health")
    assert r.headers["X-Content-Type-Options"] == "nosniff" and r.headers["X-Frame-Options"] == "DENY"
    assert r.headers["Cache-Control"] == "no-store"
    # oversized bodies are refused before parsing
    big = {"contact": "9", "note": "x" * (300 * 1024)}
    assert client.post("/api/auth/request-otp", json=big).status_code == 413

    # blocking a customer kills their live session immediately
    cust = login(client, "9876543299", name="Blocky")
    assert client.get("/api/me", headers=cust).status_code == 200
    adm = admin_headers(client)
    uid = client.get("/api/me", headers=cust).json()["id"]
    assert client.post(f"/api/admin/users/{uid}/block", headers=adm, json={"blocked": True}).status_code == 200
    assert client.get("/api/me", headers=cust).status_code == 401
    client.post(f"/api/admin/users/{uid}/block", headers=adm, json={"blocked": False})

    # "sign out of all devices" revokes every token for the account
    cust = login(client, "9876543299")
    cust2 = login(client, "9876543299")
    assert client.post("/api/auth/logout-all", headers=cust).status_code == 200
    assert client.get("/api/me", headers=cust).status_code == 401
    assert client.get("/api/me", headers=cust2).status_code == 401

    # admin actions only accept bounded, typed payloads
    assert client.post(f"/api/admin/users/{uid}/wallet-adjust", headers=adm, json={"amount_paise": 999999999, "reason": "too much"}).status_code == 422
    assert client.post(f"/api/admin/users/{uid}/wallet-adjust", headers=adm, json={"amount_paise": 500, "reason": ""}).status_code == 422
    assert client.patch("/api/admin/astrologers/1", headers=adm, json={"chat_rate_paise": "free"}).status_code == 422
    assert client.patch("/api/admin/astrologers/1", headers=adm, json={"photo_url": "javascript:alert(1)"}).status_code == 422

    # an uploaded "image" must really be an image
    astro = login(client, "9123456781", role="astrologer", name="Doc Test", **ASTRO_SIGNUP)
    r = client.post("/api/panel/kyc-document", headers=astro, files={"file": ("id.png", b"<html><script>", "image/png")})
    assert r.status_code == 400
    r = client.post("/api/panel/kyc-document", headers=astro, files={"file": ("id.jpg", b"\xff\xd8\xff\xe0real", "image/jpeg")})
    assert r.status_code == 200

    # admin password guessing is throttled per account
    for _ in range(8):
        client.post("/api/auth/admin-login", json={"email": "guess@astropower24.local", "password": "nope"})
    assert client.post("/api/auth/admin-login", json={"email": "guess@astropower24.local", "password": "nope"}).status_code == 429
    log = client.get("/api/admin/audit", headers=adm).json()
    assert any(e["action"] == "admin.login_failed" for e in log)


def test_safety_measures(client):
    # new accounts must accept the terms and confirm they are adults
    code = client.post("/api/auth/request-otp", json={"contact": "9811122233"}).json()["dev_code"]
    r = client.post("/api/auth/verify-otp", json={"contact": "9811122233", "code": code, "name": "No Consent"})
    assert r.status_code == 400 and "18" in r.json()["detail"]
    cust = login(client, "9811122233", name="Consent Given")
    assert client.patch("/api/me", headers=cust, json={"birth_place": "Delhi", "birth_date": "2015-01-01"}).status_code == 400  # under 18
    assert client.patch("/api/me", headers=cust, json={"birth_place": "Delhi", "birth_date": "2999-01-01"}).status_code == 400  # future
    assert client.patch("/api/me", headers=cust, json={"birth_place": "Delhi", "birth_date": "1991-07-07"}).status_code == 200

    # chat hides phone numbers, emails/UPI IDs and links, and posts one safety notice
    for text in ("call me on 98765 43210", "pay to guru@okicici", "mail a@b.com", "see wa.me/919876543210", "+91-98765-43210"):
        assert "[hidden]" in redact_contacts(text)[0], text
    for text in ("Born 14/08/1996 at 06:45", "Rs 500 for 20 minutes", "Saturn in the 7th house"):
        assert redact_contacts(text)[0] == text, text
    adm = admin_headers(client)
    uid = client.get("/api/me", headers=cust).json()["id"]
    client.post(f"/api/admin/users/{uid}/wallet-adjust", headers=adm, json={"amount_paise": 50000, "reason": "test credit"})
    astro_h = login(client, "9000000003")
    a3 = client.get("/api/panel/profile", headers=astro_h).json()
    client.post("/api/panel/online", headers=astro_h, json={"online": True})
    c = client.post("/api/consultations", headers=cust, json={"astrologer_id": a3["id"]}).json()
    client.post(f"/api/consultations/{c['id']}/accept", headers=astro_h)
    m = client.post(f"/api/consultations/{c['id']}/messages", headers=astro_h, json={"body": "WhatsApp me at 9876543210"}).json()
    assert m["body"] == "WhatsApp me at [hidden]"
    client.post(f"/api/consultations/{c['id']}/messages", headers=cust, json={"body": "ok 9123456789"})
    msgs = client.get(f"/api/consultations/{c['id']}/messages", headers=cust).json()
    assert sum(1 for x in msgs if x["sender_id"] is None and "hidden in chat" in x["body"]) == 1
    # the astrologer sees birth details during the session, not after it
    assert client.get(f"/api/consultations/{c['id']}", headers=astro_h).json()["customer"]["birth_date"] == "1991-07-07"
    client.post(f"/api/consultations/{c['id']}/end", headers=cust)
    assert "birth_date" not in client.get(f"/api/consultations/{c['id']}", headers=astro_h).json()["customer"]
    assert client.get(f"/api/consultations/{c['id']}", headers=cust).json()["customer"]["birth_date"] == "1991-07-07"

    # ID documents are encrypted on disk, and every admin view is logged
    newbie = login(client, "9123456782", role="astrologer", name="Enc Test", **ASTRO_SIGNUP)
    doc = b"\x89PNG\r\n\x1a\n secret id"
    assert client.post("/api/panel/kyc-document", headers=newbie, files={"file": ("id.png", doc, "image/png")}).status_code == 200
    with SessionLocal() as db:
        a = db.query(Astrologer).filter_by(display_name="Enc Test").first()
        aid, path = a.id, a.kyc_document
    assert path.endswith(".png.enc") and b"secret id" not in open(path, "rb").read()
    r = client.get(f"/api/admin/astrologers/{aid}/kyc-document", headers=adm)
    assert r.status_code == 200 and r.content == doc and r.headers["content-type"] == "image/png"
    assert client.get("/api/admin/audit", headers=adm).json()[0]["action"] == "kyc.viewed"

    # deleting an account erases personal data, keeps the ledger, and ends every session
    assert client.post("/api/me/delete", headers=newbie, json={"confirm": True}).status_code == 200
    assert client.get("/api/me", headers=newbie).status_code == 401
    import os
    assert not os.path.exists(path)
    assert client.post("/api/me/delete", headers=cust, json={"confirm": True}).status_code == 200
    with SessionLocal() as db:
        from app.models import User as U, WalletTxn
        gone = db.get(U, uid)
        assert gone.phone is None and gone.birth_date is None and gone.name == "Deleted user"
        assert db.query(WalletTxn).filter_by(user_id=uid).count() > 0  # money records retained
        assert db.query(Message).filter_by(sender_id=uid).first().body == "[message deleted]"
    # the same number can register again as a brand-new account
    assert client.post("/api/auth/request-otp", json={"contact": "9811122233", "purpose": "register"}).status_code == 200


def test_admin_two_factor(client):
    limiter.reset("login-acct:admin@astropower24.local")
    adm = admin_headers(client)
    setup = client.post("/api/admin/2fa/setup", headers=adm).json()
    secret = setup["secret"]
    assert setup["uri"].startswith("otpauth://totp/AstroPower24:")
    now_code = lambda: _totp_at(secret, int(time.time() // TOTP_STEP))  # noqa: E731
    assert client.post("/api/admin/2fa/enable", headers=adm, json={"password": "admin12345", "secret": secret, "code": "000000"}).status_code == 400
    r = client.post("/api/admin/2fa/enable", headers=adm, json={"password": "admin12345", "secret": secret, "code": now_code()})
    assert r.status_code == 200
    assert client.get("/api/admin/stats", headers=adm).status_code == 401  # older sessions ended
    fresh = {"Authorization": f"Bearer {r.json()['token']}"}

    # password alone is no longer enough
    r = client.post("/api/auth/admin-login", json={"email": "admin@astropower24.local", "password": "admin12345"})
    assert r.status_code == 200 and r.json() == {"two_factor_required": True}
    # the code used to enable can't be replayed
    r = client.post("/api/auth/admin-login", json={"email": "admin@astropower24.local", "password": "admin12345", "code": now_code()})
    assert r.status_code == 401
    next_code = _totp_at(secret, int(time.time() // TOTP_STEP) + 1)
    r = client.post("/api/auth/admin-login", json={"email": "admin@astropower24.local", "password": "admin12345", "code": next_code})
    assert r.status_code == 200 and "token" in r.json()

    # turn it off again so other tests can sign in with the password
    with SessionLocal() as db:
        from app.models import User as U
        u = db.query(U).filter_by(email="admin@astropower24.local").first()
        u.totp_last_step = None
        db.commit()
    assert client.post("/api/admin/2fa/disable", headers=fresh, json={"password": "admin12345", "code": now_code()}).status_code == 200
    limiter.reset("login-acct:admin@astropower24.local")


def test_push_notifications_and_sms(client, monkeypatch):
    from app import notify
    monkeypatch.setattr(notify.settings, "push_enabled", True)
    sent = []
    monkeypatch.setattr(notify, "_deliver", lambda msgs: sent.extend(msgs))
    monkeypatch.setattr(notify.threading, "Thread", lambda target, args, daemon: type("T", (), {"start": lambda self: target(*args)})())

    astro = login(client, "9000000004")
    token = "ExponentPushToken[abc123XYZ]"
    assert client.post("/api/me/push-token", headers=astro, json={"token": "not-a-token"}).status_code == 422
    assert client.post("/api/me/push-token", headers=astro, json={"token": token, "platform": "android"}).status_code == 200
    a4 = client.get("/api/panel/profile", headers=astro).json()
    client.post("/api/panel/online", headers=astro, json={"online": True})

    cust = login(client, "9811155566", name="Pushy")
    client.patch("/api/me", headers=cust, json={"birth_place": "Delhi", "birth_date": "1990-02-02"})
    adm = admin_headers(client)
    uid = client.get("/api/me", headers=cust).json()["id"]
    client.post(f"/api/admin/users/{uid}/wallet-adjust", headers=adm, json={"amount_paise": 50000, "reason": "test credit"})
    c = client.post("/api/consultations", headers=cust, json={"astrologer_id": a4["id"]}).json()
    assert sent and sent[-1]["to"] == token and sent[-1]["priority"] == "high"
    assert "Pushy" in sent[-1]["body"] and "1990" not in str(sent[-1])  # no birth details on the lock screen
    client.post(f"/api/consultations/{c['id']}/cancel", headers=cust)

    # signing out removes the phone; nothing more is sent to it
    assert client.post("/api/me/push-token/remove", headers=astro, json={"token": token}).status_code == 200
    n = len(sent)
    client.post("/api/consultations", headers=cust, json={"astrologer_id": a4["id"]})
    assert len(sent) == n

    # SMS: with a provider configured, phone codes go out by SMS and are not shown on screen in production
    texts = []
    monkeypatch.setattr("app.routers.auth.sms_configured", lambda: True)
    monkeypatch.setattr("app.routers.auth.send_sms_otp", lambda phone, code: texts.append((phone, code)))
    r = client.post("/api/auth/request-otp", json={"contact": "9811177788"})
    assert r.status_code == 200 and texts and texts[0][0] == "+919811177788" and len(texts[0][1]) == 6


def test_calls_off_without_a_real_provider(client, monkeypatch):
    from app import telephony
    assert client.get("/api/app-info").json()["calls_enabled"] is True  # development uses the mock
    cust = login(client, "9811188899", name="Caller")
    monkeypatch.setattr(telephony.settings, "app_env", "production")
    assert client.get("/api/app-info").json()["calls_enabled"] is False
    r = client.post("/api/consultations", headers=cust, json={"astrologer_id": 1, "kind": "call"})
    assert r.status_code == 503


def test_calls_require_explicit_test_mode_and_no_live_payments(client, monkeypatch):
    from app.config import settings
    monkeypatch.setattr(settings, "mock_calls_enabled", False)
    assert client.get("/api/app-info").json()["calls_enabled"] is False
    monkeypatch.setattr(settings, "mock_calls_enabled", True)
    monkeypatch.setattr(settings, "razorpay_key_id", "rzp_live_test_only")
    assert client.get("/api/app-info").json()["calls_enabled"] is False
    monkeypatch.setattr(settings, "razorpay_key_id", "")
    monkeypatch.setattr(settings, "telephony_provider", "cisco")
    assert client.get("/api/app-info").json()["calls_enabled"] is False


def test_admin_ip_allowlist_and_sign_in_alerts(client, monkeypatch):
    from app import config
    from app.routers import auth as auth_router
    alerts = []
    monkeypatch.setattr(auth_router, "alert_new_sign_in", lambda email, ip, when, admin=False: alerts.append(ip))
    limiter.reset("login-acct:admin@astropower24.local")
    adm = admin_headers(client)

    # with an allowlist that excludes the test client, admin sign-in and admin pages are refused
    monkeypatch.setattr(config.settings, "admin_allowed_ips", "203.0.113.0/24")
    assert client.get("/api/admin/stats", headers=adm).status_code == 403
    assert client.post("/api/auth/admin-login", json={"email": "admin@astropower24.local", "password": "admin12345"}).status_code == 403
    monkeypatch.setattr(config.settings, "admin_allowed_ips", "testclient, 127.0.0.1")  # unparseable entries are ignored safely
    assert client.get("/api/admin/stats", headers=adm).status_code == 403
    monkeypatch.setattr(config.settings, "admin_allowed_ips", "")
    assert client.get("/api/admin/stats", headers=adm).status_code == 200
    # customers are never affected by the admin allowlist
    monkeypatch.setattr(config.settings, "admin_allowed_ips", "203.0.113.0/24")
    cust = login(client, "9811199900", name="Allow")
    assert client.get("/api/me", headers=cust).status_code == 200
    monkeypatch.setattr(config.settings, "admin_allowed_ips", "")

    # a sign-in from a network never seen before triggers an alert; a familiar one doesn't
    with SessionLocal() as db:
        from app.models import AuditLog
        db.add(AuditLog(actor_id=1, action="admin.login", detail={"ip": "198.51.100.9"}))
        db.query(AuditLog).filter(AuditLog.action == "admin.login", AuditLog.detail["ip"].as_string() == "testclient").delete(synchronize_session=False)
        db.commit()
    admin_headers(client)
    assert alerts == ["testclient"]
    admin_headers(client)
    assert alerts == ["testclient"]


def test_payment_page_is_locked_down(client, monkeypatch):
    from app import config
    from app.models import PaymentOrder
    monkeypatch.setattr(config.settings, "razorpay_key_id", "rzp_test_dummy")
    with SessionLocal() as db:
        db.add(PaymentOrder(user_id=1, provider_order_id="order_csp_test", amount_paise=10000))
        db.commit()
    r = client.get("/api/pay/order_csp_test")
    csp = r.headers["content-security-policy"]
    assert r.status_code == 200 and "frame-ancestors 'none'" in csp and "'nonce-" in csp
    nonce = csp.split("'nonce-")[1].split("'")[0]
    assert r.text.count(f'nonce="{nonce}"') == 2


def _set(key, value):
    from app.services import set_setting
    with SessionLocal() as db:
        set_setting(db, key, value)
        db.commit()


def _accept_and_reply(client, cid, astro):
    client.post(f"/api/consultations/{cid}/accept", headers=astro)
    client.post(f"/api/consultations/{cid}/messages", headers=astro, json={"body": "Hello, I'm here."})


def test_welcome_offer_and_spending_limit(client):
    _set("free_first_minutes", 5)
    try:
        cust = login(client, "9822200001", name="Newbie")
        client.patch("/api/me", headers=cust, json={"birth_place": "Delhi", "birth_date": "1994-04-04"})
        astro = login(client, "9000000005")
        a5 = client.get("/api/panel/profile", headers=astro).json()
        client.post("/api/panel/online", headers=astro, json={"online": True})
        # first consultation starts with an empty wallet and the first 5 minutes are free
        c = client.post("/api/consultations", headers=cust, json={"astrologer_id": a5["id"]}).json()
        assert c["free_minutes"] == 5
        _accept_and_reply(client, c["id"], astro)
        backdate(c["id"], 5 * 60)
        with SessionLocal() as db:
            expire_and_cutoff(db)  # free time used up and nothing in the wallet -> ends, charged nothing
        got = client.get(f"/api/consultations/{c['id']}", headers=cust).json()
        assert got["status"] == "ended" and got["amount_paise"] == 0
        # the offer is once per customer
        adm = admin_headers(client)
        uid = client.get("/api/me", headers=cust).json()["id"]
        client.post(f"/api/admin/users/{uid}/wallet-adjust", headers=adm, json={"amount_paise": 100000, "reason": "test credit"})
        rate = a5["chat_rate_paise"]
        # spending limit: must cover at least a minute, and the session stops at it
        assert client.post("/api/consultations", headers=cust, json={"astrologer_id": a5["id"], "spend_limit_paise": rate - 1}).status_code == 400
        c = client.post("/api/consultations", headers=cust, json={"astrologer_id": a5["id"], "spend_limit_paise": rate * 2}).json()
        assert c["free_minutes"] == 0 and c["spend_limit_paise"] == rate * 2
        _accept_and_reply(client, c["id"], astro)
        assert client.get(f"/api/consultations/{c['id']}", headers=cust).json()["max_seconds"] == 120
        backdate(c["id"], 2 * 60)
        with SessionLocal() as db:
            expire_and_cutoff(db)
        got = client.get(f"/api/consultations/{c['id']}", headers=cust).json()
        assert got["end_reason"] == "spending limit reached" and got["amount_paise"] == rate * 2
    finally:
        _set("free_first_minutes", 0)


def test_no_reply_is_free_and_refund_requests(client):
    cust = login(client, "9822200002", name="Waiter")
    client.patch("/api/me", headers=cust, json={"birth_place": "Delhi", "birth_date": "1990-09-09"})
    adm = admin_headers(client)
    uid = client.get("/api/me", headers=cust).json()["id"]
    client.post(f"/api/admin/users/{uid}/wallet-adjust", headers=adm, json={"amount_paise": 100000, "reason": "test credit"})
    astro = login(client, "9000000006")
    a6 = client.get("/api/panel/profile", headers=astro).json()
    client.post("/api/panel/online", headers=astro, json={"online": True})
    # astrologer accepts but never replies: after 2 minutes the chat ends and costs nothing
    c = client.post("/api/consultations", headers=cust, json={"astrologer_id": a6["id"]}).json()
    client.post(f"/api/consultations/{c['id']}/accept", headers=astro)
    backdate(c["id"], 2 * 60)
    with SessionLocal() as db:
        expire_and_cutoff(db)
    got = client.get(f"/api/consultations/{c['id']}", headers=cust).json()
    assert got["status"] == "ended" and got["end_reason"] == "astrologer did not reply" and got["amount_paise"] == 0
    assert client.get("/api/wallet", headers=cust).json()["balance_paise"] == 100000
    # a refund can't be requested for a free session
    r = client.post("/api/support/tickets", headers=cust, json={"subject": "Refund please", "message": "No reply", "consultation_id": c["id"], "refund_requested": True})
    assert r.status_code == 400

    # a paid session can be reported once for a refund, and admins see it flagged with the amount
    c = client.post("/api/consultations", headers=cust, json={"astrologer_id": a6["id"]}).json()
    _accept_and_reply(client, c["id"], astro)
    backdate(c["id"], 60)
    client.post(f"/api/consultations/{c['id']}/end", headers=cust)
    body = {"subject": "Refund please", "message": "Answers were vague", "consultation_id": c["id"], "refund_requested": True}
    assert client.post("/api/support/tickets", headers=cust, json=body).status_code == 200
    assert client.post("/api/support/tickets", headers=cust, json=body).status_code == 409
    t = next(t for t in client.get("/api/admin/tickets", headers=adm).json() if t["consultation_id"] == c["id"])
    assert t["refund_requested"] and t["consultation"]["amount_paise"] > 0
    # someone else's consultation can't be reported
    other = login(client, "9822200003", name="Other")
    body["consultation_id"] = c["id"]
    assert client.post("/api/support/tickets", headers=other, json=body).status_code == 404

    # remedies: written by the astrologer, saved for the customer, contact details hidden
    r = client.post(f"/api/consultations/{c['id']}/remedies", headers=astro, json={"text": "Chant daily. Call 9876543210 for gems."})
    assert r.status_code == 200 and "[hidden]" in r.json()["remedies"]
    assert client.post(f"/api/consultations/{c['id']}/remedies", headers=cust, json={"text": "nope nope"}).status_code == 403
    mine = client.get("/api/me/remedies", headers=cust).json()
    assert mine and mine[0]["id"] == c["id"]


def test_topics_favourites_alerts_family(client):
    assert "Marriage" in client.get("/api/astrologers/topics").json()
    marriage = client.get("/api/astrologers?topic=Marriage").json()
    assert marriage and all("Marriage" in a["topics"] for a in marriage)
    assert client.get("/api/astrologers?language=Tamil").json()

    cust = login(client, "9822200004", name="Fan")
    client.post("/api/panel/online", headers=login(client, "9000000006"), json={"online": False})  # earlier tests left everyone online
    offline = next(a for a in client.get("/api/astrologers").json() if not a["is_online"])
    online = next(a for a in client.get("/api/astrologers").json() if a["is_online"] and not a["is_busy"])
    assert client.post(f"/api/astrologers/{offline['id']}/favorite", headers=cust, json={"on": True}).status_code == 200
    assert [a["id"] for a in client.get("/api/me/favorites", headers=cust).json()] == [offline["id"]]
    # alerts only make sense for someone not available right now
    assert client.post(f"/api/astrologers/{online['id']}/alert", headers=cust, json={"on": True}).status_code == 409
    assert client.post(f"/api/astrologers/{offline['id']}/alert", headers=cust, json={"on": True}).status_code == 200
    assert client.get("/api/me/saved", headers=cust).json() == {"favorites": [offline["id"]], "alerts": [offline["id"]]}
    with SessionLocal() as db:
        phone = db.get(Astrologer, offline["id"]).user.phone
    astro = login(client, phone)
    client.post("/api/panel/online", headers=astro, json={"online": True})
    assert client.get("/api/me/saved", headers=cust).json()["alerts"] == []  # sent and cleared
    client.post("/api/panel/online", headers=astro, json={"online": False})

    # family profiles: any age, own only, used for a consultation's birth details
    r = client.post("/api/me/family", headers=cust, json={"name": "Aarav", "relation": "Son", "gender": "male", "birth_date": "2015-06-01", "birth_time": "", "birth_place": "Pune"})
    assert r.status_code == 200
    fid = r.json()["id"]
    assert client.post("/api/me/family", headers=cust, json={"name": "X", "relation": "Boss", "birth_date": "2015-06-01"}).status_code == 422
    other = login(client, "9822200005", name="Nosy")
    assert client.put(f"/api/me/family/{fid}", headers=other, json={"name": "Hack", "relation": "Son", "birth_date": "2015-06-01"}).status_code == 404
    adm = admin_headers(client)
    uid = client.get("/api/me", headers=cust).json()["id"]
    client.post(f"/api/admin/users/{uid}/wallet-adjust", headers=adm, json={"amount_paise": 100000, "reason": "test credit"})
    # no own birth date needed when consulting about a family member
    c = client.post("/api/consultations", headers=cust, json={"astrologer_id": online["id"], "profile_id": fid}).json()
    assert c["for_profile"] == {"name": "Aarav", "relation": "Son"} and c["customer"]["birth_date"] == "2015-06-01"
    client.post(f"/api/consultations/{c['id']}/cancel", headers=cust)
    assert client.delete(f"/api/me/family/{fid}", headers=cust).status_code == 200
    assert client.get("/api/me/family", headers=cust).json() == []


def test_horoscope_and_invoices(client):
    from app.horoscope import sun_sign
    assert sun_sign("1996-08-14") == "Karka" and sun_sign("1990-01-05") == "Dhanu" and sun_sign("1990-04-20") == "Mesha"
    cust = login(client, "9822200006", name="Stars")
    assert client.get("/api/me/horoscope", headers=cust).status_code == 404
    client.patch("/api/me", headers=cust, json={"birth_place": "Delhi", "birth_date": "1996-08-14", "daily_horoscope": True})
    h = client.get("/api/me/horoscope", headers=cust).json()
    assert h["sign"] == "Karka" and h["text"] and 1 <= h["lucky_number"] <= 9 and not h["written_by_team"]
    assert client.get("/api/me", headers=cust).json()["daily_horoscope"] is True
    hi = client.get("/api/me/horoscope?lang=hi", headers=cust).json()
    assert hi["sign"] == "कर्क" and hi["lucky_number"] == h["lucky_number"] and any("\u0900" <= ch <= "\u097f" for ch in hi["text"])
    # the team's own text replaces the built-in guidance for that day
    adm = admin_headers(client)
    client.put("/api/admin/horoscopes", headers=adm, json={"day": h["day"], "texts": {"Karka": "Written by our astrologer."}})
    h2 = client.get("/api/me/horoscope", headers=cust).json()
    assert h2["text"] == "Written by our astrologer." and h2["written_by_team"]

    # GST invoice for a recharge: a short-lived signed link, only for your own recharge
    r = client.post("/api/wallet/recharge", headers=cust, json={"amount_paise": 50000}).json()
    client.post("/api/wallet/verify", headers=cust, json={"razorpay_order_id": r["order_id"], "razorpay_payment_id": "pay_x", "razorpay_signature": "x"})
    txn = next(t for t in client.get("/api/wallet", headers=cust).json()["transactions"] if t["kind"] == "recharge")
    link = client.post(f"/api/wallet/invoices/{txn['id']}/link", headers=cust).json()["url"]
    page = client.get(link[link.index("/api/"):])
    assert page.status_code == 200 and "₹500.00" in page.text and "₹590.00" in page.text
    assert client.get(link[link.index("/api/"):].replace("sig=", "sig=0")).status_code == 403
    other = login(client, "9822200007", name="Snoop")
    assert client.post(f"/api/wallet/invoices/{txn['id']}/link", headers=other).status_code == 404


def test_admin_payment_history(client, monkeypatch):
    adm = admin_headers(client)
    cust = login(client, "9822200031", name="Payer")
    paid = client.post("/api/wallet/recharge", headers=cust, json={"amount_paise": 20000}).json()
    client.post("/api/wallet/verify", headers=cust, json={"razorpay_order_id": paid["order_id"], "razorpay_payment_id": "pay_ok1", "razorpay_signature": "x"})
    dropped = client.post("/api/wallet/recharge", headers=cust, json={"amount_paise": 10000}).json()

    # a failed attempt reported by Razorpay's webhook is kept, with the reason
    import hashlib
    import hmac
    import json as _json
    from app.config import settings
    monkeypatch.setattr(settings, "razorpay_webhook_secret", "whsec")
    body = _json.dumps({"event": "payment.failed", "payload": {"payment": {"entity": {
        "id": "pay_bad1", "order_id": dropped["order_id"], "error_description": "Card declined"}}}}).encode()
    sig = hmac.new(b"whsec", body, hashlib.sha256).hexdigest()
    assert client.post("/api/payments/razorpay/webhook", content=body, headers={"X-Razorpay-Signature": sig}).status_code == 200
    assert client.post("/api/payments/razorpay/webhook", content=body, headers={"X-Razorpay-Signature": "nope"}).status_code == 400

    assert client.get("/api/admin/payments", headers=cust).status_code == 403
    page = client.get("/api/admin/payments", headers=adm).json()
    mine = [r for r in page["rows"] if r["customer"]["name"] == "Payer"]
    assert [r["status"] for r in mine] == ["failed", "paid"]
    assert mine[1]["payable_paise"] == 23600 and mine[1]["gst_paise"] == 3600 and mine[1]["payment_id"] == "pay_ok1"
    assert mine[0]["failure_reason"] == "Card declined"
    assert page["totals"]["paid_count"] >= 1 and page["totals"]["failed_count"] >= 1
    assert page["totals"]["gst_paise"] == page["totals"]["paid_paise"] - page["totals"]["wallet_paise"]

    # search by Razorpay payment id, filter by status
    assert [r["payment_id"] for r in client.get("/api/admin/payments?q=pay_ok1", headers=adm).json()["rows"]] == ["pay_ok1"]
    assert all(r["status"] == "failed" for r in client.get("/api/admin/payments?status=failed", headers=adm).json()["rows"])

    csv_text = client.get("/api/admin/payments.csv?q=Payer", headers=adm).text
    assert csv_text.startswith("Date (UTC),Status") and "pay_ok1" in csv_text and "236.00" in csv_text


def real_payment_fixture(client, monkeypatch):
    """Provider-shaped data without contacting Razorpay or moving real money."""
    import secrets
    import hashlib
    import hmac
    from types import SimpleNamespace
    from app.config import settings
    from app.routers import me
    customer = login(client, '98' + ''.join(str(secrets.randbelow(10)) for _ in range(8)), name='Payment QA')
    monkeypatch.setattr(settings, 'razorpay_key_id', 'rzp_test_local_only')
    monkeypatch.setattr(settings, 'razorpay_key_secret', 'local_payment_secret')
    monkeypatch.setattr(settings, 'razorpay_webhook_secret', 'local_webhook_secret')
    order_id = 'order_' + secrets.token_hex(6)
    payment = {'id': 'pay_' + secrets.token_hex(6), 'order_id': order_id, 'amount': 11800,
               'currency': 'INR', 'status': 'captured', 'amount_refunded': 0}
    client_stub = SimpleNamespace(
        order=SimpleNamespace(create=lambda data: {'id': order_id}, payments=lambda oid: {'items': [dict(payment)]}),
        payment=SimpleNamespace(fetch=lambda pid: dict(payment)))
    monkeypatch.setattr(me, '_razorpay', lambda: client_stub)
    order = client.post('/api/wallet/recharge', headers=customer, json={'amount_paise': 10000}).json()
    assert order['payable_paise'] == 11800
    signature = hmac.new(b'local_payment_secret', f"{order_id}|{payment['id']}".encode(), hashlib.sha256).hexdigest()
    body = {'razorpay_order_id': order_id, 'razorpay_payment_id': payment['id'], 'razorpay_signature': signature}
    return customer, order_id, payment, body, client_stub


def payment_webhook(client, payment, event='payment.captured'):
    import hashlib
    import hmac
    import json
    raw = json.dumps({'event': event, 'payload': {'payment': {'entity': payment}}}).encode()
    signature = hmac.new(b'local_webhook_secret', raw, hashlib.sha256).hexdigest()
    return client.post('/api/payments/razorpay/webhook', content=raw, headers={'X-Razorpay-Signature': signature})


@pytest.mark.parametrize('field,value,expected', [
    ('status', 'authorized', 409), ('amount', 11799, 400), ('currency', 'USD', 400),
    ('order_id', 'order_somebody_else', 400), ('amount_refunded', 11800, 409),
])
def test_payment_capture_and_order_binding(client, monkeypatch, field, value, expected):
    customer, order_id, payment, body, _ = real_payment_fixture(client, monkeypatch)
    payment[field] = value
    assert client.post('/api/wallet/verify', headers=customer, json=body).status_code == expected
    assert client.get('/api/wallet', headers=customer).json()['balance_paise'] == 0


def test_payment_callback_webhook_and_bad_signature_never_double_credit(client, monkeypatch):
    customer, order_id, payment, body, _ = real_payment_fixture(client, monkeypatch)
    assert client.post('/api/wallet/verify', headers=customer, json=body).status_code == 200
    assert payment_webhook(client, payment).status_code == 200
    assert 'Payment successful' in client.post('/api/pay/callback', data=body).text
    assert client.post('/api/wallet/verify', headers=customer, json={**body, 'razorpay_signature': 'tampered'}).status_code == 400
    failed = {**payment, 'status': 'failed', 'error_description': 'Late failed attempt'}
    assert payment_webhook(client, failed, 'payment.failed').status_code == 200
    assert client.post('/api/wallet/verify', headers=customer, json=body).status_code == 200
    info = client.get('/api/wallet', headers=customer).json()
    assert info['balance_paise'] == 10000
    assert len([t for t in info['transactions'] if t['kind'] == 'recharge']) == 1
    assert client.get(f'/api/wallet/orders/{order_id}', headers=customer).json()['status'] == 'paid'


def test_payment_callback_waits_for_capture_and_status_recovers(client, monkeypatch):
    customer, order_id, payment, body, _ = real_payment_fixture(client, monkeypatch)
    payment['status'] = 'authorized'
    assert 'not captured yet' in client.post('/api/pay/callback', data=body).text
    assert client.get('/api/wallet', headers=customer).json()['balance_paise'] == 0
    payment['status'] = 'captured'
    recovered = client.get(f'/api/wallet/orders/{order_id}', headers=customer)
    assert recovered.status_code == 200 and recovered.json() == {'status': 'paid', 'balance_paise': 10000}
    assert client.get(f'/api/wallet/orders/{order_id}', headers=admin_headers(client)).status_code == 404


def test_payment_webhook_checks_capture_amount_and_malformed_payload(client, monkeypatch):
    customer, order_id, payment, body, _ = real_payment_fixture(client, monkeypatch)
    assert payment_webhook(client, {**payment, 'amount': 1}).status_code == 400
    assert payment_webhook(client, {**payment, 'status': 'authorized'}).status_code == 409
    assert payment_webhook(client, {}).status_code == 400
    assert client.get('/api/wallet', headers=customer).json()['balance_paise'] == 0
    assert payment_webhook(client, payment, 'order.paid').status_code == 200
    assert client.get('/api/wallet', headers=customer).json()['balance_paise'] == 10000


def test_concurrent_payment_webhook_credits_once(client, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    customer, order_id, payment, body, _ = real_payment_fixture(client, monkeypatch)
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda _: payment_webhook(client, payment), range(4)))
    assert [r.status_code for r in results] == [200] * 4
    info = client.get('/api/wallet', headers=customer).json()
    assert info['balance_paise'] == 10000
    assert len([t for t in info['transactions'] if t['kind'] == 'recharge']) == 1


def test_hosted_checkout_uses_original_order_total(client, monkeypatch):
    from app.services import get_setting, set_setting
    customer, order_id, payment, body, _ = real_payment_fixture(client, monkeypatch)
    with SessionLocal() as db:
        old = get_setting(db, 'gst_percent')
        set_setting(db, 'gst_percent', 25)
        db.commit()
    try:
        assert '₹118.00' in client.get(f'/api/pay/{order_id}').text
    finally:
        with SessionLocal() as db:
            set_setting(db, 'gst_percent', old)
            db.commit()


def test_demo_key_gates_demo_helpers(client, monkeypatch):
    """On an internet demo server, demo logins and on-screen OTP codes are only for apps that send DEMO_KEY."""
    from app.config import settings
    monkeypatch.setattr(settings, "demo_key", "k-demo")
    assert client.get("/api/auth/demo-accounts").status_code == 404
    assert client.post("/api/auth/demo-login", json={"who": "customer"}).status_code == 404
    limiter.reset("otp-ip:testclient")
    r = client.post("/api/auth/request-otp", json={"contact": "+919999999999", "purpose": "login"})
    assert r.status_code == 200 and "dev_code" not in r.json()
    ok = {"X-Demo-Key": "k-demo"}
    assert client.get("/api/auth/demo-accounts", headers=ok).status_code == 200
    assert client.post("/api/auth/demo-login", json={"who": "customer"}, headers=ok).status_code == 200
    limiter.reset("otp-ip:testclient")
    assert "dev_code" in client.post("/api/auth/request-otp", json={"contact": "+919999999999", "purpose": "login"}, headers=ok).json()


def test_demo_helpers_disabled_with_live_payments_or_disabled_flag(client, monkeypatch):
    from app.config import settings
    monkeypatch.setattr(settings, "demo_key", "k-demo")
    headers = {"X-Demo-Key": "k-demo"}
    for flag, key in [(False, ""), (True, "rzp_live_test_only")]:
        monkeypatch.setattr(settings, "demo_enabled", flag)
        monkeypatch.setattr(settings, "razorpay_key_id", key)
        assert client.get("/api/auth/demo-accounts", headers=headers).status_code == 404
        for role in ("customer", "astrologer", "admin"):
            assert client.post("/api/auth/demo-login", json={"who": role}, headers=headers).status_code == 404


def test_kyc_document_signed_link(client):
    """Phones can't send the admin header to a browser, so the admin app asks for a short-lived signed link."""
    astro = login(client, "9123456782", role="astrologer", name="Link Test", **ASTRO_SIGNUP)
    assert client.post("/api/panel/kyc-document", headers=astro,
                       files={"file": ("id.png", b"\x89PNG\r\n\x1a\n data", "image/png")}).status_code == 200
    adm = admin_headers(client)
    aid = next(a["id"] for a in client.get("/api/admin/astrologers?status=pending", headers=adm).json() if a["display_name"] == "Link Test")

    assert client.post(f"/api/admin/astrologers/{aid}/kyc-document/link").status_code in (401, 403)  # needs an admin
    url = client.post(f"/api/admin/astrologers/{aid}/kyc-document/link", headers=adm).json()["url"]
    r = client.get(url)  # no auth header: the signature is the auth
    assert r.status_code == 200 and r.headers["content-type"].startswith("image/png")
    assert client.get(url + "x").status_code == 403  # tampered signature
    assert client.get(url.replace(f"admin=", "admin=99")).status_code == 403  # signature bound to the admin
    assert client.get(f"/api/admin/astrologers/{aid}/kyc-document").status_code in (401, 403)  # old route still locked
    log = client.get("/api/admin/audit?kind=", headers=adm).json()
    assert any(e.get("action") == "kyc.viewed" for e in (log if isinstance(log, list) else log.get("items", [])))


class _FakeResp:
    def __init__(self, status, data=None):
        self.status_code, self._data = status, data or {}

    def json(self):
        return self._data

    def raise_for_status(self):
        if self.status_code >= 400:
            import httpx
            raise httpx.HTTPStatusError("bad", request=None, response=None)


def test_google_sign_in(client, monkeypatch):
    """Google ID tokens are verified with Google and only accepted for our own OAuth clients."""
    from app import config
    from app.routers import auth as auth_router
    calls = []
    good = {"iss": "https://accounts.google.com", "aud": "web-client-id", "email": "gsignin@example.com",
            "email_verified": "true", "name": "Google Person"}
    monkeypatch.setattr(auth_router.httpx, "get", lambda url, params, timeout: calls.append(params["id_token"]) or
                        _FakeResp(200, dict(good, aud="other-app" if params["id_token"].startswith("foreign") else good["aud"])))
    limiter.reset("verify-ip:testclient")

    # Not configured: the apps hide the button, the API says so.
    monkeypatch.setattr(config.settings, "google_client_ids", "")
    assert client.post("/api/auth/google", json={"id_token": "x" * 30, "accept_terms": True}).status_code == 503

    monkeypatch.setattr(config.settings, "google_client_ids", "web-client-id, android-client-id")
    # A token minted for someone else's app is refused even though Google says it is valid.
    assert client.post("/api/auth/google", json={"id_token": "foreign-0123456789abcdef0123", "accept_terms": True}).status_code == 401
    # New accounts must accept the terms, like code sign-up.
    assert client.post("/api/auth/google", json={"id_token": "tok-1-0123456789abcdef0123"}).status_code == 400
    r = client.post("/api/auth/google", json={"id_token": "tok-1-0123456789abcdef0123", "accept_terms": True})
    assert r.status_code == 200, r.text
    assert r.json()["is_new"] and r.json()["user"]["name"] == "Google Person"
    me = client.get("/api/me", headers={"Authorization": f"Bearer {r.json()['token']}"}).json()
    assert me["email"] == "gsignin@example.com"
    # Second time: same account, no terms needed.
    r = client.post("/api/auth/google", json={"id_token": "tok-2-0123456789abcdef0123"})
    assert r.status_code == 200 and not r.json()["is_new"]
    # An email code for the same address reaches the same account (matched by verified email).
    hdr = login(client, "gsignin@example.com")
    assert client.get("/api/me", headers=hdr).json()["id"] == me["id"]


def test_customer_new_network_alert(client, monkeypatch):
    """Customers and astrologers get a sign-in alert from an unknown network, not only admins."""
    from app.routers import auth as auth_router
    alerts = []
    monkeypatch.setattr(auth_router, "alert_new_sign_in", lambda email, ip, when, admin=False: alerts.append((email, admin)))
    monkeypatch.setattr(auth_router, "client_ip", lambda request: "198.51.100.9")
    monkeypatch.setattr(auth_router, "demo_allowed", lambda request: True)  # test codes from a pretend internet address
    login(client, "alerts@example.com")            # first sign-in creates the account: no alert
    login(client, "alerts@example.com")            # same network: no alert
    assert alerts == []
    monkeypatch.setattr(auth_router, "client_ip", lambda request: "203.0.113.77")
    login(client, "alerts@example.com")            # new network: alert, to the customer, not as admin
    assert alerts == [("alerts@example.com", False)]


def test_brevo_email(monkeypatch):
    """With BREVO_API_KEY set, mail goes through Brevo's API and carries the configured sender."""
    from app import config, notify
    sent = []
    monkeypatch.setattr(config.settings, "brevo_api_key", "xkeysib-test")
    monkeypatch.setattr(config.settings, "smtp_from", "no-reply@astropower24.com")
    monkeypatch.setattr(notify.httpx, "post", lambda url, headers, json, timeout: sent.append((url, headers["api-key"], json)) or _FakeResp(201))
    notify.send_email("to@example.com", "Hello", "Body text")
    url, key, payload = sent[0]
    assert url == notify.BREVO_URL and key == "xkeysib-test"
    assert payload["to"] == [{"email": "to@example.com"}] and payload["sender"]["email"] == "no-reply@astropower24.com"
    assert payload["subject"] == "Hello" and payload["textContent"] == "Body text"
    assert notify.email_configured()


@pytest.mark.parametrize("status", [201, 401])
def test_brevo_authorized_source_address(monkeypatch, status):
    """A configured source family is used, and provider rejections still fail delivery."""
    import httpx
    import json
    from app import notify
    calls = []
    transports = []
    monkeypatch.setattr(notify.settings, "brevo_api_key", "xkeysib-test")
    monkeypatch.setattr(notify.settings, "brevo_source_address", "0.0.0.0")

    def handle(request):
        calls.append(request)
        return httpx.Response(status, json={"messageId": "test-message"} if status == 201
                              else {"code": "unauthorized", "message": "Unrecognised IP"})

    def transport(**kwargs):
        transports.append(kwargs)
        return httpx.MockTransport(handle)

    monkeypatch.setattr(notify.httpx, "HTTPTransport", transport)
    if status == 201:
        notify.send_email("to@example.com", "Test", "Body")
    else:
        with pytest.raises(httpx.HTTPStatusError):
            notify.send_email("to@example.com", "Test", "Body")
    assert transports == [{"local_address": "0.0.0.0"}]
    assert len(calls) == 1
    assert str(calls[0].url) == notify.BREVO_URL
    assert calls[0].headers["api-key"] == "xkeysib-test"
    assert json.loads(calls[0].content)["to"] == [{"email": "to@example.com"}]


def test_widget_login_binds_challenge_and_prevents_replay(client, monkeypatch):
    from app import msg91_widget
    from app.models import OtpCode
    from app.config import settings
    monkeypatch.setattr(settings, "sms_provider", "msg91_widget")
    monkeypatch.setattr(settings, "msg91_widget_id", "widget-at-send")
    monkeypatch.setattr(msg91_widget, "send", lambda phone: "private-req-1")
    checked = []
    monkeypatch.setattr(msg91_widget, "verify", lambda *args: checked.append(args))
    contact = "+919824000011"
    limiter.reset("otp-ip:testclient")
    limiter.reset("verify-ip:testclient")
    result = client.post("/api/auth/request-otp", json={"contact": contact, "purpose": "register"})
    assert result.status_code == 200
    assert result.json() == {"sent": True, "contact": contact}  # no local debug code or provider ID
    with SessionLocal() as db:
        challenge = db.query(OtpCode).filter_by(contact=contact).one()
        assert challenge.code_hash == "" and challenge.provider_request_id == "private-req-1"
    monkeypatch.setattr(settings, "msg91_widget_id", "new-widget-after-request")
    body = {"contact": contact, "code": "123456", "accept_terms": True}
    result = client.post("/api/auth/verify-otp", json=body)
    assert result.status_code == 200, result.text
    assert result.json()["user"]["phone"] == contact
    assert checked == [(contact, "private-req-1", "widget-at-send", "123456")]
    assert client.post("/api/auth/verify-otp", json=body).status_code == 400
    assert len(checked) == 1


def test_widget_attempts_expiry_and_failed_sends(client, monkeypatch):
    from app import msg91_widget
    from app.models import OtpCode
    from app.models import utcnow
    from datetime import timedelta
    from app.config import settings
    from fastapi import HTTPException
    monkeypatch.setattr(settings, "sms_provider", "msg91_widget")
    monkeypatch.setattr(settings, "msg91_widget_id", "widget-test")
    monkeypatch.setattr(msg91_widget, "send", lambda phone: "req-limit")
    attempts = []
    def refused(*args):
        attempts.append(args)
        raise HTTPException(400, "Incorrect code")
    monkeypatch.setattr(msg91_widget, "verify", refused)
    contact = "+919824000012"
    limiter.reset("otp-ip:testclient")
    limiter.reset("verify-ip:testclient")
    assert client.post("/api/auth/request-otp", json={"contact": contact}).status_code == 200
    body = {"contact": contact, "code": "654321", "accept_terms": True}
    for _ in range(settings.otp_max_attempts + 1):
        assert client.post("/api/auth/verify-otp", json=body).status_code == 400
    assert len(attempts) == settings.otp_max_attempts
    with SessionLocal() as db:
        assert db.query(OtpCode).filter_by(contact=contact).one().used
    expired = "+919824000014"
    assert client.post("/api/auth/request-otp", json={"contact": expired}).status_code == 200
    with SessionLocal() as db:
        challenge = db.query(OtpCode).filter_by(contact=expired).one()
        challenge.expires_at = utcnow() - timedelta(seconds=1)
        db.commit()
    result = client.post("/api/auth/verify-otp", json={**body, "contact": expired})
    assert result.status_code == 400 and "expired" in result.json()["detail"]
    assert len(attempts) == settings.otp_max_attempts  # expired challenges never reach MSG91
    def unavailable(phone):
        raise HTTPException(503, "SMS service unavailable")
    monkeypatch.setattr(msg91_widget, "send", unavailable)
    failed = "+919824000013"
    assert client.post("/api/auth/request-otp", json={"contact": failed}).status_code == 503
    with SessionLocal() as db:
        assert db.query(OtpCode).filter_by(contact=failed).count() == 0
        assert db.query(User).filter_by(phone=contact).count() == 0

@pytest.fixture
def voice_case(client, monkeypatch):
    from app import voice
    from app.config import settings
    from app.services import set_setting
    monkeypatch.setattr(settings, 'telephony_provider', 'livekit')
    monkeypatch.setattr(settings, 'livekit_url', 'wss://voice.example.test/voice')
    monkeypatch.setattr(settings, 'livekit_api_key', 'test-voice-key')
    monkeypatch.setattr(settings, 'livekit_api_secret', 'test-voice-secret-at-least-32-characters')
    # This fixture reuses the seeded astrologer across several voice scenarios.
    monkeypatch.setattr(settings, 'otp_requests_per_window', 100)
    closed = []
    monkeypatch.setattr(voice, 'create_room', lambda cid: f'ap24-{cid}-test')
    monkeypatch.setattr(voice, 'close_room', lambda room: closed.append(room))
    monkeypatch.setattr(voice, 'participants', lambda room: [])
    phone = '98' + str(time.time_ns())[-8:]
    cust = login(client, phone, name='Voice test')
    cust['X-App-Capabilities'] = 'internet-voice-v1'
    client.patch('/api/me', headers=cust, json={'birth_place': 'Delhi', 'birth_date': '1990-01-01'})
    astro = login(client, '+919000000001', role='astrologer')
    astro['X-App-Capabilities'] = 'internet-voice-v1'
    customer_id = client.get('/api/me', headers=cust).json()['id']
    astro_user_id = client.get('/api/me', headers=astro).json()['id']
    with SessionLocal() as db:
        set_setting(db, 'free_first_minutes', 0)
        db.get(User, customer_id).wallet_paise = 50000
        a = db.query(Astrologer).filter_by(user_id=astro_user_id).one()
        a.is_online = True
        aid = a.id
        db.commit()
    result = client.post('/api/consultations', headers=cust, json={'astrologer_id': aid, 'kind': 'call'})
    assert result.status_code == 200, result.text
    cid = result.json()['id']
    yield cust, astro, cid, customer_id, astro_user_id, closed
    with SessionLocal() as db:
        c = db.get(Consultation, cid)
        if c.status in ('requested', 'connecting', 'active'):
            c.status = 'cancelled'
        db.commit()


def test_voice_waits_for_both_microphones_and_scopes_join_tokens(client, monkeypatch, voice_case):
    from app import voice
    import jwt
    cust, astro, cid, uid, aid, closed = voice_case
    accepted = client.post(f'/api/consultations/{cid}/accept', headers=astro)
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()['status'] == 'connecting' and accepted.json()['started_at'] is None
    assert client.get('/api/panel/requests', headers=astro).json()[0]['status'] == 'connecting'
    assert client.post(f'/api/consultations/{cid}/voice-token', headers=admin_headers(client)).status_code == 403
    token_response = client.post(f'/api/consultations/{cid}/voice-token', headers=cust)
    claims = jwt.decode(token_response.json()['token'], options={'verify_signature': False})
    assert claims['sub'] == f'user-{uid}'
    assert claims['video']['room'] == f'ap24-{cid}-test'
    assert claims['video']['canPublishSources'] == ['microphone']
    assert claims['video']['canPublishData'] is False
    assert not claims['video'].get('roomAdmin')
    assert claims['exp'] - claims['nbf'] <= 120
    members = [{'identity': f'user-{x}', 'state': 'ACTIVE', 'tracks': []} for x in (uid, aid)]
    monkeypatch.setattr(voice, 'participants', lambda room: members)
    with SessionLocal() as db:
        c = db.get(Consultation, cid)
        assert not voice.reconcile(db, c)
        members[0]['tracks'] = [{'source': 'MICROPHONE'}]
        assert not voice.reconcile(db, c)
        members[1]['tracks'] = [{'source': 'MICROPHONE'}]
        assert voice.reconcile(db, c)
        db.commit()
        assert c.status == 'active' and c.started_at is not None
    backdate(cid, 65)
    ended = client.post(f'/api/consultations/{cid}/end', headers=cust).json()
    assert ended['status'] == 'ended' and ended['billed_minutes'] == 2
    assert closed == [f'ap24-{cid}-test']
    assert client.post(f'/api/consultations/{cid}/voice-token', headers=cust).status_code == 409


def test_voice_connection_timeout_is_free(client, voice_case):
    cust, astro, cid, uid, aid, closed = voice_case
    client.post(f'/api/consultations/{cid}/accept', headers=astro)
    with SessionLocal() as db:
        c = db.get(Consultation, cid)
        c.voice_connect_started_at -= timedelta(seconds=80)
        db.commit()
        expire_and_cutoff(db)
        assert c.status == 'cancelled' and c.amount_paise == 0
        assert db.get(User, uid).wallet_paise == 50000
    assert closed == [f'ap24-{cid}-test']


def test_voice_disconnect_settles_once_and_retries_room_cleanup(client, monkeypatch, voice_case):
    from app import voice
    cust, astro, cid, uid, aid, closed = voice_case
    client.post(f'/api/consultations/{cid}/accept', headers=astro)
    with SessionLocal() as db:
        c = db.get(Consultation, cid)
        c.status, c.started_at = 'active', __import__('app.models', fromlist=['utcnow']).utcnow() - timedelta(seconds=65)
        db.commit()
    monkeypatch.setattr(voice, 'close_room', lambda room: (_ for _ in ()).throw(HTTPException(503, 'down')))
    changes = voice.reconcile_calls()
    assert len(changes) == 1 and changes[0][3]['status'] == 'ended'
    balance = client.get('/api/wallet', headers=cust).json()['balance_paise']
    monkeypatch.setattr(voice, 'close_room', lambda room: closed.append(room))
    assert voice.reconcile_calls() == []
    assert closed == [f'ap24-{cid}-test']
    assert client.get('/api/wallet', headers=cust).json()['balance_paise'] == balance
    with SessionLocal() as db:
        assert db.get(Consultation, cid).voice_room_closed


def test_voice_webhook_verifies_signature_and_body(client, monkeypatch, voice_case):
    import base64, hashlib, json
    from datetime import timedelta
    from livekit import api as lk
    from app.config import settings
    from app import voice
    monkeypatch.setattr(voice, 'reconcile_calls', lambda: [])
    body = json.dumps({'event': 'participant_joined'})
    token = (lk.AccessToken(settings.livekit_api_key, settings.livekit_api_secret)
        .with_sha256(base64.b64encode(hashlib.sha256(body.encode()).digest()).decode())
        .with_ttl(timedelta(minutes=1)).to_jwt())
    assert client.post('/api/voice/webhook', content=body).status_code == 401
    assert client.post('/api/voice/webhook', content=body+' ', headers={'Authorization': token}).status_code == 401
    assert client.post('/api/voice/webhook', content=body, headers={'Authorization': token}).status_code == 200


def test_fcm_and_browser_registration_logout_isolation(client, monkeypatch):
    import base64
    from app.models import PushToken, BrowserPush
    from app.routers import me
    from app.config import settings
    monkeypatch.setattr(settings, 'push_enabled', True)
    monkeypatch.setattr(me, 'web_configured', lambda: True)
    one = login(client, '9876999101', name='Push one')
    two = login(client, '9876999102', name='Push two')
    token = {'token': 'fcm:' + 'a'*140, 'platform': 'android', 'provider': 'fcm'}
    assert client.post('/api/me/push-token', headers=one, json=token).status_code == 200
    assert client.post('/api/me/push-token', headers=two, json=token).status_code == 200
    client.post('/api/me/push-token/remove', headers=one, json=token)
    assert client.get('/api/me/notifications', headers=two).json()['registered_devices'] == 1
    invalid = {**token, 'platform': 'ios'}
    assert client.post('/api/me/push-token', headers=two, json=invalid).status_code == 422
    keys = {k: base64.urlsafe_b64encode(bytes(n)).decode().rstrip('=') for k,n in [('p256dh',65),('auth',16)]}
    subscription = {'endpoint': 'https://updates.push.services.mozilla.com/wpush/v2/test-ap24', 'keys': keys}
    assert client.post('/api/me/browser-push', headers=one, json=subscription).status_code == 200
    assert client.post('/api/me/browser-push', headers=two, json=subscription).status_code == 200
    client.post('/api/me/browser-push/remove', headers=one, json={'endpoint':subscription['endpoint']})
    assert client.get('/api/me/notifications', headers=two).json()['registered_browsers'] == 1
    for endpoint in ['http://localhost/private', 'https://169.254.169.254/latest', 'https://fcm.googleapis.com.attacker.test/x', 'https://fcm.googleapis.com:444/x']:
        assert client.post('/api/me/browser-push', headers=two, json={**subscription,'endpoint':endpoint}).status_code == 422
    client.post('/api/me/push-token/remove', headers=two, json=token)
    client.post('/api/me/browser-push/remove', headers=two, json={'endpoint':subscription['endpoint']})
    assert client.post('/api/me/notifications/test', headers=two).status_code == 400


def test_old_apps_cannot_start_or_accept_internet_calls(client, voice_case):
    cust, astro, cid, uid, aid, closed = voice_case
    assert client.get('/api/app-info').json()['calls_enabled'] is False
    assert client.get('/api/app-info', headers=cust).json()['calls_enabled'] is True
    old = {'Authorization': astro['Authorization']}
    assert client.post(f'/api/consultations/{cid}/accept', headers=old).status_code == 426
    assert client.get(f'/api/consultations/{cid}', headers=cust).json()['status'] == 'requested'


def test_concurrent_voice_termination_debits_and_credits_once(client, voice_case):
    from concurrent.futures import ThreadPoolExecutor
    from app.models import utcnow, WalletTxn
    from app.services import finish_consultation
    cust, astro, cid, uid, aid, closed = voice_case
    client.post(f'/api/consultations/{cid}/accept', headers=astro)
    with SessionLocal() as db:
        c = db.get(Consultation, cid)
        c.status, c.started_at = 'active', utcnow() - timedelta(seconds=65)
        earning_before = c.astrologer.earnings_paise
        db.commit()
    def stop(_):
        with SessionLocal() as db:
            finish_consultation(db, db.get(Consultation, cid), 'concurrent end test')
            db.commit()
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(stop, range(4)))
    with SessionLocal() as db:
        c = db.get(Consultation, cid)
        assert c.billed_minutes == 2
        assert db.get(User, uid).wallet_paise == 50000 - c.amount_paise
        assert c.astrologer.earnings_paise == earning_before + c.astrologer_share_paise
        assert db.query(WalletTxn).filter_by(ref=f'consult:{cid}').count() == 1


def test_app_crash_report_lands_in_activity_log(client):
    r = client.post("/api/app-crash", json={"message": "TypeError: x is undefined", "stack": "at Home", "platform": "android", "version": "1.1.0"})
    assert r.status_code == 200
    rows = client.get("/api/admin/audit", headers=admin_headers(client)).json()
    crash = next(x for x in rows if x["action"] == "app.crash")
    assert crash["detail"]["message"].startswith("TypeError") and crash["detail"]["platform"] == "android"


def test_activity_log_tells_the_whole_story(client):
    """Every step a customer and an expert take shows up in the admin's activity feed, searchable and filterable."""
    adm = admin_headers(client)
    cust = login(client, "9876511223", name="Lakshmi")          # new account: OTP sent, account created, signed in
    ast = login(client, "9000011223", role="astrologer", name="Zephyrine Dev", **ASTRO_SIGNUP)
    with SessionLocal() as db:
        a = db.query(Astrologer).join(User).filter(User.phone == "+919000011223").first()
        a.status, a.is_online = "approved", False
        u = db.query(User).filter(User.phone == "+919876511223").first()
        u.wallet_paise, u.birth_date = 100000, "1990-01-01"
        aid, uid = a.id, u.id
        db.commit()
    client.post("/api/panel/online", json={"online": True}, headers=ast)
    cid = client.post("/api/consultations", json={"astrologer_id": aid, "kind": "chat"}, headers=cust).json()["id"]
    client.post(f"/api/consultations/{cid}/accept", headers=ast)
    client.post(f"/api/consultations/{cid}/messages", json={"body": "Namaste"}, headers=ast)
    client.post(f"/api/consultations/{cid}/end", headers=cust)
    client.post(f"/api/consultations/{cid}/review", json={"rating": 4, "comment": "good"}, headers=cust)
    client.post("/api/auth/logout", headers=ast)

    feed = client.get(f"/api/admin/activity?consultation_id={cid}&days=1", headers=adm).json()
    assert [r["action"] for r in feed["rows"]] == ["consultation.review", "consultation.ended", "consultation.accepted", "consultation.requested"]
    ended = feed["rows"][1]
    assert ended["customer"]["name"] == "Lakshmi" and ended["astrologer"]["name"] == "Zephyrine Dev" and ended["detail"]["kind"] == "chat"

    mine = client.get(f"/api/admin/activity?user_id={uid}&days=1", headers=adm).json()
    actions = {r["action"] for r in mine["rows"]}
    assert {"account.created", "auth.login", "consultation.requested", "consultation.review"} <= actions
    assert mine["counts"]["accounts"] >= 1 and mine["counts"]["sessions"] >= 4 and len(mine["series"]) == 1

    expert = client.get(f"/api/admin/activity?astrologer_id={aid}&group=experts&days=1", headers=adm).json()
    assert [r["action"] for r in expert["rows"]][:2] == ["astrologer.online", "astrologer.online"]  # offline at sign-out, online before
    assert expert["rows"][0]["detail"]["online"] is False and expert["rows"][1]["detail"]["online"] is True

    found = client.get("/api/admin/activity?q=Zephyrine&group=sessions&days=1", headers=adm).json()
    assert found["rows"] and all(r["astrologer"]["name"] == "Zephyrine Dev" for r in found["rows"])
    otp = next(r for r in client.get("/api/admin/activity?group=signins&days=1&limit=200", headers=adm).json()["rows"] if r["action"] == "auth.otp_sent")
    assert "****" in otp["detail"]["contact"] and "9876511223" not in otp["detail"]["contact"]  # never the full number

    page = client.get("/api/admin/activity?days=1&limit=3", headers=adm).json()
    assert len(page["rows"]) == 3 and page["next"]
    older = client.get(f"/api/admin/activity?days=1&limit=3&before={page['next']}", headers=adm).json()
    assert older["rows"] and older["rows"][0]["id"] != page["rows"][0]["id"]

    csv_text = client.get("/api/admin/activity.csv?days=1", headers=adm).text
    assert "Lakshmi requested a chat with Zephyrine Dev" in csv_text and "Lakshmi rated Zephyrine Dev 4/5" in csv_text


def test_payment_webhook_replays_ignored_and_rejections_logged(client, monkeypatch):
    """A provider retry or a replayed copy of a webhook never credits twice; a bad signature is logged and alerted."""
    import hashlib
    import hmac
    import json
    customer, order_id, payment, body, _ = real_payment_fixture(client, monkeypatch)
    first = payment_webhook(client, payment)
    assert first.status_code == 200 and not first.json().get("duplicate")
    again = payment_webhook(client, payment)
    assert again.status_code == 200 and again.json().get("duplicate") is True
    # Razorpay's own event id wins over the body: a different body with a known id is still a replay.
    raw = json.dumps({"event": "order.paid", "payload": {"payment": {"entity": payment}}}).encode()
    headers = {"X-Razorpay-Signature": hmac.new(b"local_webhook_secret", raw, hashlib.sha256).hexdigest(), "X-Razorpay-Event-Id": "evt_replay_1"}
    assert client.post("/api/payments/razorpay/webhook", content=raw, headers=headers).json().get("duplicate") is None
    assert client.post("/api/payments/razorpay/webhook", content=raw, headers=headers).json().get("duplicate") is True
    info = client.get("/api/wallet", headers=customer).json()
    assert info["balance_paise"] == 10000 and len([t for t in info["transactions"] if t["kind"] == "recharge"]) == 1
    assert "limits" in info and info["limits"]["min_paise"] <= 10000 <= info["limits"]["max_paise"]

    assert client.post("/api/payments/razorpay/webhook", content=b"{}", headers={"X-Razorpay-Signature": "forged"}).status_code == 400
    adm = admin_headers(client)
    log = client.get("/api/admin/activity?group=wallet&days=1&limit=200", headers=adm).json()["rows"]
    assert any(r["action"] == "payment.webhook_rejected" and r["detail"]["reason"] == "bad signature" for r in log)
    safety = client.get("/api/admin/payments/safety", headers=adm).json()
    assert safety["webhook_configured"] and safety["events_24h"] >= 2 and safety["rejected_24h"] >= 1
    assert safety["limits"]["daily_cap_paise"] > safety["limits"]["max_paise"]


def test_recharge_limits_and_velocity(client):
    from app.services import get_setting, set_setting
    cust = login(client, "9876522334", name="Limit QA")
    keys = ("recharge_min_paise", "recharge_max_paise", "recharge_daily_cap_paise", "recharge_attempts_per_hour")
    with SessionLocal() as db:
        old = {k: get_setting(db, k) for k in keys}
        for k, v in zip(keys, (5000, 20000, 25000, 3)):
            set_setting(db, k, v)
        db.commit()
    try:
        recharge = lambda paise: client.post("/api/wallet/recharge", headers=cust, json={"amount_paise": paise})
        assert recharge(1000).status_code == 400 and "between" in recharge(1000).json()["detail"]
        assert recharge(25000).status_code == 400
        for _ in range(2):
            order = recharge(10000).json()
            r = client.post("/api/wallet/verify", headers=cust, json={"razorpay_order_id": order["order_id"], "razorpay_payment_id": "mock_pay",
                                                                        "razorpay_signature": "mock"})
            assert r.status_code == 200
        assert client.get("/api/wallet", headers=cust).json()["balance_paise"] == 20000
        # Rs 200 paid today + Rs 100 would pass Rs 250: refused, and attempts in the hour are also capped.
        blocked = recharge(10000)
        assert blocked.status_code == 400 and "Daily recharge limit" in blocked.json()["detail"]
        assert recharge(5000).status_code == 200  # Rs 50 keeps the day under the cap (third order this hour)
        assert recharge(5000).status_code == 429  # fourth attempt within the hour
        adm = admin_headers(client)
        log = client.get("/api/admin/activity?group=wallet&days=1&limit=200", headers=adm).json()["rows"]
        rules = {r["detail"]["rule"] for r in log if r["action"] == "payment.limit_blocked"}
        assert {"amount", "daily_cap", "attempts"} <= rules
    finally:
        with SessionLocal() as db:
            for k, v in old.items():
                set_setting(db, k, v)
            db.commit()


def test_reconciliation_credits_missed_payment_and_ledger_check(client, monkeypatch):
    from datetime import timedelta
    from app.models import PaymentOrder, User
    customer, order_id, payment, body, _ = real_payment_fixture(client, monkeypatch)
    # The customer paid but neither the app callback nor the webhook ever reached us.
    with SessionLocal() as db:
        order = db.query(PaymentOrder).filter_by(provider_order_id=order_id).one()
        order.created_at -= timedelta(minutes=15)
        uid = order.user_id
        db.commit()
    adm = admin_headers(client)
    report = client.post("/api/admin/payments/check", headers=adm).json()
    # Other tests hand customers a balance directly in the database, which the check rightly reports; judge this customer only.
    mine = lambda rep: [p for p in rep["problems"] if p.get("user_id") == uid]
    baseline = report["integrity"]["problem_count"]
    assert report["reconciliation"]["credited"] >= 1 and not mine(report["integrity"])
    assert client.get("/api/wallet", headers=customer).json()["balance_paise"] == 10000
    assert client.get(f"/api/wallet/orders/{order_id}", headers=customer).json()["status"] == "paid"
    log = client.get("/api/admin/activity?group=wallet&days=1&limit=200", headers=adm).json()["rows"]
    assert any(r["action"] == "payment.reconciled" and r["detail"]["order_id"] == order_id for r in log)
    assert client.get("/api/admin/payments/safety", headers=adm).json()["last_check"]["integrity"]["problem_count"] == baseline
    # A balance that does not match its ledger is found, named, and never silently corrected.
    with SessionLocal() as db:
        u = db.get(User, uid)
        u.wallet_paise += 500
        db.commit()
    try:
        broken = client.post("/api/admin/payments/check", headers=adm).json()["integrity"]
        assert not broken["ok"] and broken["problem_count"] == baseline + 1
        assert [p["kind"] for p in mine(broken)] == ["balance_mismatch"] and mine(broken)[0]["wallet_paise"] == mine(broken)[0]["ledger_paise"] + 500
        assert client.get("/api/wallet", headers=customer).json()["balance_paise"] == 10500
    finally:
        with SessionLocal() as db:
            db.get(User, uid).wallet_paise -= 500
            db.commit()
    assert client.post("/api/admin/payments/check", headers=adm).json()["integrity"]["problem_count"] == baseline


def test_bank_details_encrypted_masked_and_change_pauses_payouts(client):
    from datetime import timedelta
    from app.models import Astrologer
    astro = login(client, "9000022334", role="astrologer", name="Bank QA", **ASTRO_SIGNUP)
    profile = {"display_name": "Bank QA Expert", "skills": ["Tarot"], "languages": ["Hindi"], "experience_years": 4,
               "chat_rate_paise": 1800, "call_rate_paise": 2200, "kyc_id_type": "PAN", "kyc_id_number": "BANKQ1234F",
               "bank_account": "111122223333", "bank_ifsc": "SBIN0000001"}
    assert client.put("/api/panel/profile", headers=astro, json=profile).status_code == 200
    adm = admin_headers(client)
    aid = next(a["id"] for a in client.get("/api/admin/astrologers?status=pending", headers=adm).json() if a["display_name"] == "Bank QA Expert")
    client.post(f"/api/admin/astrologers/{aid}/status", headers=adm, json={"status": "approved"})
    with SessionLocal() as db:
        a = db.get(Astrologer, aid)
        assert a.bank_account.startswith("gAAAA") and "1111" not in a.bank_account  # encrypted at rest
        assert a.bank_changed_at is None  # first entry is not a change
        a.earnings_paise = 50000
        db.commit()
    assert client.get("/api/panel/profile", headers=astro).json()["bank_account"] == "111122223333"  # the owner sees it
    assert client.post("/api/panel/payouts", headers=astro, json={"amount_paise": 20000}).status_code == 200
    assert client.post("/api/panel/payouts", headers=astro, json={"amount_paise": 10000}).status_code == 409  # one at a time
    listed = next(p for p in client.get("/api/admin/payouts", headers=adm).json() if p["astrologer_id"] == aid)
    assert listed["bank_account"] == "••••3333" and listed["bank_recently_changed"] is False
    assert client.get(f"/api/admin/astrologers/{aid}", headers=adm).json()["bank_account"] == "••••3333"
    client.post(f"/api/admin/payouts/{listed['id']}", headers=adm, json={"status": "paid", "note": "Transferred"})

    # Changing the account: both sides are told, payouts pause for 48 hours, the admin sees the flag.
    assert client.put("/api/panel/profile", headers=astro, json={**profile, "bank_account": "999988887777"}).status_code == 200
    r = client.post("/api/panel/payouts", headers=astro, json={"amount_paise": 10000})
    assert r.status_code == 403 and "48 hours" in r.json()["detail"]
    reveal = client.get(f"/api/admin/astrologers/{aid}/bank", headers=adm).json()
    assert reveal["bank_account"] == "999988887777" and reveal["bank_recently_changed"] is True
    log = client.get(f"/api/admin/activity?astrologer_id={aid}&days=1&limit=200", headers=adm).json()["rows"]
    actions = [row["action"] for row in log]
    assert "bank.added" in actions and "bank.changed" in actions and "bank.viewed" in actions and "payout.blocked" in actions
    changed = next(row for row in log if row["action"] == "bank.changed")
    assert changed["detail"] == {"user_id": changed["detail"]["user_id"], "astrologer_id": aid, "ending": "7777", "previous_ending": "3333"}
    with SessionLocal() as db:
        db.get(Astrologer, aid).bank_changed_at -= timedelta(days=3)
        db.commit()
    assert client.post("/api/panel/payouts", headers=astro, json={"amount_paise": 10000}).status_code == 200


def test_production_requires_webhook_secret_with_razorpay_keys():
    from app.config import Settings
    base = dict(app_env="production", jwt_secret="x" * 40, admin_password="a-long-admin-password-1", data_encryption_key="k",
                otp_debug=False, cors_origins="https://app.example.com", database_url="postgresql://x", razorpay_key_id="rzp_live_abc",
                razorpay_key_secret="s")
    assert any("RAZORPAY_WEBHOOK_SECRET" in p for p in Settings(**base).production_problems())
    assert not any("RAZORPAY_WEBHOOK_SECRET" in p for p in Settings(**base, razorpay_webhook_secret="w").production_problems())


def test_recharge_bonus_and_invite_rewards(client):
    """A bonus on bigger packs and the invite reward on a friend's first recharge, each paid exactly once."""
    from app.services import get_setting, set_setting
    keys = ("recharge_bonus_percent", "recharge_bonus_min_paise", "referral_bonus_paise")
    with SessionLocal() as db:
        old = {k: get_setting(db, k) for k in keys}
        for k, v in zip(keys, (10, 50000, 5000)):
            set_setting(db, k, v)
        db.commit()
    try:
        asha = login(client, "9876533445", name="Asha")
        mine = client.get("/api/me/referral", headers=asha).json()
        assert mine["enabled"] and len(mine["code"]) == 6 and mine["invited"] == 0 and mine["code"] in mine["share_text"]
        assert client.get("/api/me/referral", headers=asha).json()["code"] == mine["code"]  # stable
        bela = login(client, "9876533446", name="Bela")
        assert client.post("/api/me/referral", headers=asha, json={"code": mine["code"]}).status_code == 404  # not your own
        assert client.post("/api/me/referral", headers=bela, json={"code": "zzzzzz"}).status_code == 404
        applied = client.post("/api/me/referral", headers=bela, json={"code": mine["code"].lower()})
        assert applied.status_code == 200 and applied.json()["can_enter_code"] is False
        assert client.post("/api/me/referral", headers=bela, json={"code": mine["code"]}).status_code == 409

        def recharge(headers, paise):
            order = client.post("/api/wallet/recharge", headers=headers, json={"amount_paise": paise}).json()
            r = client.post("/api/wallet/verify", headers=headers, json={"razorpay_order_id": order["order_id"], "razorpay_payment_id": "mock_pay", "razorpay_signature": "mock"})
            assert r.status_code == 200, r.text
            return r.json()["balance_paise"]

        # Bela's first recharge: Rs 100 pack, no pack bonus (under Rs 500), but both friends get the Rs 50 invite reward.
        assert recharge(bela, 10000) == 15000
        assert client.get("/api/wallet", headers=asha).json()["balance_paise"] == 5000
        summary = client.get("/api/me/referral", headers=asha).json()
        assert summary["invited"] == 1 and summary["rewarded"] == 1 and summary["earned_paise"] == 5000
        # Second recharge: no invite reward again; a Rs 500 pack earns the 10% bonus.
        assert recharge(bela, 50000) == 15000 + 50000 + 5000
        assert client.get("/api/wallet", headers=asha).json()["balance_paise"] == 5000
        kinds = [t["description"] for t in client.get("/api/wallet", headers=bela).json()["transactions"]]
        assert any("10% recharge bonus" in k for k in kinds) and sum("Invite reward" in k for k in kinds) == 1
        assert client.post("/api/me/referral", headers=bela, json={"code": mine["code"]}).status_code in (400, 409)
        wallet = client.get("/api/wallet", headers=bela).json()
        assert wallet["bonus"] == {"percent": 10, "min_paise": 50000} and wallet["referral_bonus_paise"] == 5000
        log = client.get("/api/admin/activity?group=wallet&days=1&limit=200", headers=admin_headers(client)).json()["rows"]
        assert {"wallet.bonus", "wallet.referral", "referral.applied"} <= {r["action"] for r in log}
    finally:
        with SessionLocal() as db:
            for k, v in old.items():
                set_setting(db, k, v)
            db.commit()


def test_expert_earnings_insights(client):
    """The expert's earnings screen gets a 14-day series and the hour their sessions usually start."""
    from app.models import Astrologer
    from app.security import create_token
    with SessionLocal() as db:
        a = db.query(Astrologer).filter(Astrologer.status == "approved").order_by(Astrologer.id).first()
        astro = {"Authorization": f"Bearer {create_token(a.user)}"}  # a direct token: the seeded phone's code quota is used by other tests
    e = client.get("/api/panel/earnings", headers=astro).json()
    assert len(e["daily"]) == 14 and all({"date", "paise", "minutes", "sessions"} <= set(d) for d in e["daily"])
    assert e["week_paise"] == sum(d["paise"] for d in e["daily"][-7:]) and e["week_sessions"] >= 0
    assert e["best_hour"] is None or 0 <= e["best_hour"] <= 23
    assert e["rating_week"] is None or 1 <= e["rating_week"] <= 5


def test_step_up_required_for_sensitive_admin_actions(client):
    from datetime import timedelta
    from app.models import User, utcnow
    adm = admin_headers(client)
    with SessionLocal() as db:
        admin = db.query(User).filter(User.role == "admin").first()
        admin.elevated_until = utcnow() - timedelta(minutes=1)  # the confirmation has expired
        aid = admin.id
        db.commit()
    r = client.put("/api/admin/settings", headers=adm, json={"gst_percent": 18})
    assert r.status_code == 403 and r.json()["detail"] == "reauth_required"
    assert client.get("/api/admin/settings", headers=adm).status_code == 200  # reading never needs it
    limiter.reset(f"reauth-acct:{aid}")
    assert client.post("/api/admin/reauth", headers=adm, json={"password": "wrong-password"}).status_code == 401
    ok = client.post("/api/admin/reauth", headers=adm, json={"password": "admin12345"})
    assert ok.status_code == 200 and ok.json()["elevated_until"] and ok.json()["two_factor"] is False
    assert client.put("/api/admin/settings", headers=adm, json={"gst_percent": 18}).status_code == 200
    assert client.get("/api/admin/security", headers=adm).json()["elevated_until"]
    log = client.get("/api/admin/activity?group=admin&days=1&limit=50", headers=adm).json()["rows"]
    assert {"admin.reauth", "admin.reauth_failed"} <= {r["action"] for r in log}


def test_security_watchdog_alarms_and_sealed_log(client, monkeypatch):
    from app import security_watch as sw
    from app.models import AuditLog
    adm = admin_headers(client)
    sw.record_response("/api/boom", 500)
    sw.record_response("/api/slow", 429)
    assert sw.errors_in(60) >= 1 and sw.throttles_in(60) >= 1
    # Two wrong admin passwords inside ten minutes must open the password-guessing alarm (threshold lowered for the test).
    monkeypatch.setattr(sw, "RULES", [(k, t, c, (2 if k == "failed_admin_logins" else th), m) for k, t, c, th, m in sw.RULES])
    for _ in range(2):
        limiter.reset("login-ip:testclient")
        limiter.reset("login-acct:admin@astropower24.local")
        client.post("/api/auth/admin-login", json={"email": "admin@astropower24.local", "password": "guess"})
    r = client.post("/api/admin/security/check", headers=adm).json()
    assert "failed_admin_logins" in r["tick"]["opened"] and r["sealed"] > 0 and r["audit_chain"]["ok"]
    o = client.get("/api/admin/security", headers=adm).json()
    alarm = next(a for a in o["alarms"] if a["kind"] == "failed_admin_logins")
    assert alarm["count"] >= 2 and alarm["threshold"] == 2 and o["metrics"]["errors_1h"] >= 1 and o["metrics"]["throttled_1h"] >= 1
    assert o["posture"]["total"] >= 10 and 0 <= o["posture"]["score"] <= 100 and any(i["key"] == "audit_chain" and i["ok"] for i in o["posture"]["items"])
    assert client.get("/api/admin/stats", headers=adm).json()["security_alarms_open"] >= 1
    assert client.post(f"/api/admin/security/alarms/{alarm['id']}/resolve", headers=adm).json()["resolved_at"]
    assert client.post(f"/api/admin/security/alarms/{alarm['id']}/resolve", headers=adm).status_code == 409
    log = client.get("/api/admin/activity?group=admin&days=1&limit=100", headers=adm).json()["rows"]
    assert {"security.alarm", "security.alarm_resolved", "security.check"} <= {row["action"] for row in log}
    # Editing a sealed entry behind the application's back breaks the chain at exactly that entry.
    with SessionLocal() as db:
        row = db.query(AuditLog).filter(AuditLog.hash.isnot(None)).order_by(AuditLog.id).first()
        rid, original = row.id, dict(row.detail or {})
        row.detail = {**original, "tampered": True}
        db.commit()
    try:
        broken = client.post("/api/admin/security/check", headers=adm).json()["audit_chain"]
        assert broken["ok"] is False and broken["broken_at"] == rid
    finally:
        with SessionLocal() as db:
            db.get(AuditLog, rid).detail = original
            db.commit()
    assert client.post("/api/admin/security/check", headers=adm).json()["audit_chain"]["ok"]


def test_id_numbers_encrypted_masked_and_revealed_with_a_log_entry(client):
    from app.models import Astrologer
    astro = login(client, "9000033445", role="astrologer", name="ID QA", **ASTRO_SIGNUP)
    profile = {"display_name": "ID QA Expert", "skills": ["Tarot"], "languages": ["Hindi"], "experience_years": 3,
               "chat_rate_paise": 1500, "call_rate_paise": 2000, "kyc_id_type": "PAN", "kyc_id_number": "ABCDE9876F",
               "bank_account": "444455556666", "bank_ifsc": "SBIN0000002"}
    assert client.put("/api/panel/profile", headers=astro, json=profile).status_code == 200
    with SessionLocal() as db:
        a = db.query(Astrologer).join(User).filter(User.phone == "+919000033445").one()
        assert a.kyc_id_number.startswith("gAAAA") and "9876" not in a.kyc_id_number
        aid = a.id
    assert client.get("/api/panel/profile", headers=astro).json()["kyc_id_number"] == "ABCDE9876F"
    adm = admin_headers(client)
    listed = next(x for x in client.get("/api/admin/astrologers?status=pending", headers=adm).json() if x["id"] == aid)
    assert listed["kyc_id_number"] == "••••876F" and listed["bank_account"] == "••••6666"
    assert client.get(f"/api/admin/astrologers/{aid}", headers=adm).json()["kyc_id_number"] == "••••876F"
    assert client.get(f"/api/admin/astrologers/{aid}/kyc-number", headers=adm).json()["kyc_id_number"] == "ABCDE9876F"
    log = client.get(f"/api/admin/activity?astrologer_id={aid}&days=1", headers=adm).json()["rows"]
    assert any(r["action"] == "kyc.number_viewed" for r in log)


def test_recent_sign_ins(client):
    cust = login(client, "9876544556", name="Sign QA")
    rows = client.get("/api/me/sign-ins", headers=cust).json()
    assert rows and rows[0]["new_account"] is True and rows[0]["ip"] and rows[0]["method"]


def test_panchang_birth_chart_and_matching(client):
    # Known: 26 Oct 2026 is a full moon; 12 Aug 2026 a new moon (solar eclipse). Wednesday Rahu kaal is around noon.
    full = client.get("/api/panchang?day=2026-10-26").json()
    assert full["tithi"]["name"] == "Purnima" and full["tithi"]["paksha"] == "Shukla"
    assert client.get("/api/panchang?day=2026-08-12").json()["tithi"]["name"] == "Amavasya"
    wed = client.get("/api/panchang?day=2026-11-04").json()
    assert wed["weekday"] == "Wednesday" and wed["sunrise"][11:13] == "06" and wed["sunset"][11:13] == "17"
    assert wed["rahu_kaal"]["start"][11:13] == "12" and wed["nakshatra"]["name"] and 1 <= wed["nakshatra"]["pada"] <= 4
    assert client.get("/api/panchang?lat=51.5&lon=0").status_code == 400  # India only
    chart = client.post("/api/birth-chart", json={"date": "1996-08-14", "time": "06:45"}).json()
    assert chart["time_known"] and chart["moon_rashi"] and chart["nakshatra"] and chart["gana"] in ("Deva", "Manushya", "Rakshasa")
    assert "_rashi" not in chart
    m = client.post("/api/matching", json={"boy": {"date": "1994-02-10", "time": "09:30"}, "girl": {"date": "1996-08-14", "time": "06:45"}}).json()
    assert m["max"] == 36 and 0 <= m["total"] <= 36 and len(m["kootas"]) == 8
    assert m["total"] == sum(k["score"] for k in m["kootas"]) and all(0 <= k["score"] <= k["max"] for k in m["kootas"])
    same = client.post("/api/matching", json={"boy": {"date": "1996-08-14", "time": "06:45"}, "girl": {"date": "1996-08-14", "time": "06:45"}}).json()
    assert next(k for k in same["kootas"] if k["name"] == "Nadi")["score"] == 0 and "Nadi dosha" in same["doshas"]
    assert client.post("/api/matching", json={"boy": {"date": "1800-01-01"}, "girl": {"date": "1996-08-14"}}).status_code == 400


def test_sponsored_astrologers_are_labelled_counted_and_capped(client):
    """Sponsored placements: labelled, one count per viewer per half hour, and they stop when the budget runs out."""
    limiter.reset("ads:testclient")
    limiter.reset("ad-click:testclient")
    admin = admin_headers(client)
    with SessionLocal() as db:
        a = db.query(Astrologer).filter(Astrologer.status == "approved", Astrologer.ad_active.is_(False)).first()
        aid, owner = a.id, a.user
        astro_h = {"Authorization": "Bearer " + create_token(owner)}
    before = {x["id"] for x in client.get("/api/astrologers/sponsored").json()}
    assert aid not in before
    r = client.put(f"/api/admin/astrologers/{aid}/ads", headers=admin, json={"active": True, "budget_paise": 1000, "cpc_paise": 500})
    assert r.status_code == 200 and r.json()["active"]
    shown = client.get("/api/astrologers/sponsored?placement=home&limit=6").json()
    assert aid in [x["id"] for x in shown] and all(x["sponsored"] for x in shown)
    client.get("/api/astrologers/sponsored?limit=6")  # same viewer within 30 min: not counted twice
    assert client.post(f"/api/astrologers/{aid}/ad-click").json()["counted"] is True
    assert client.post(f"/api/astrologers/{aid}/ad-click").json()["counted"] is False
    stats = client.get(f"/api/admin/astrologers/{aid}/ads", headers=admin).json()
    assert (stats["impressions"], stats["clicks"], stats["spent_paise"]) == (1, 1, 500)
    cust = login(client, "+919811100077", name="Ad Viewer")
    # a click without having been shown the ad is never charged
    assert client.post(f"/api/astrologers/{aid}/ad-click", headers=cust).json()["counted"] is False
    client.get("/api/astrologers/sponsored?limit=6", headers=cust)
    assert client.post(f"/api/astrologers/{aid}/ad-click", headers=cust).json()["counted"] is True  # budget now used up
    assert aid not in [x["id"] for x in client.get("/api/astrologers/sponsored?limit=6").json()]
    mine = client.get("/api/panel/ads", headers=astro_h).json()
    assert mine["exhausted"] and mine["spent_paise"] == 1000 and len(mine["daily"]) == 14
    assert client.get("/api/panel/ads", headers=cust).status_code == 403


def test_gst_buckets_split_rajasthan_rest_of_india_and_abroad(client):
    """Recharges are taxed and reported in three buckets: Rajasthan (CGST + SGST), rest of India (IGST), international."""
    admin = admin_headers(client)
    before = {b["region"]: b for b in client.get("/api/admin/revenue?period=day", headers=admin).json()["buckets"]}
    for phone, state in (("+919811100081", "Rajasthan"), ("+919811100082", "Karnataka"), ("+919811100083", "Outside India")):
        limiter.reset("recharge-ip:testclient")
        h = login(client, phone, name="Tax " + state)
        order = client.post("/api/wallet/recharge", headers=h, json={"amount_paise": 10000, "state": state}).json()
        assert order["payable_paise"] == 11800
        if state == "Rajasthan":
            assert (order["cgst_paise"], order["sgst_paise"], order["igst_paise"]) == (900, 900, 0)
        else:
            assert (order["cgst_paise"], order["igst_paise"]) == (0, 1800)
        client.post("/api/wallet/verify", headers=h, json={"razorpay_order_id": order["order_id"], "razorpay_payment_id": "pay_t",
                                                         "razorpay_signature": "x"})
    assert client.post("/api/wallet/recharge", headers=h, json={"amount_paise": 10000, "state": "Atlantis"}).status_code == 400
    rep = client.get("/api/admin/revenue?period=day", headers=admin).json()
    after = {b["region"]: b for b in rep["buckets"]}
    assert after["RJ"]["cgst_paise"] - before["RJ"]["cgst_paise"] == 900 and after["RJ"]["sgst_paise"] - before["RJ"]["sgst_paise"] == 900
    assert after["IN"]["igst_paise"] - before["IN"]["igst_paise"] == 1800
    assert after["INTL"]["recharges"] - before["INTL"]["recharges"] == 1
    assert len(rep["series"]) == 24 and "top_by_demand" in rep and "top_by_earnings" in rep
    for period in ("week", "month", "year"):
        assert client.get(f"/api/admin/revenue?period={period}", headers=admin).status_code == 200
    csv_text = client.get("/api/admin/revenue.csv?period=day", headers=admin).text
    assert "Rajasthan (CGST + SGST)" in csv_text and "International" in csv_text


def test_sos_complaints_and_minor_call_block(client):
    """SOS is astrologer-only and logged; complaints are customer-only; under-18 customers cannot start calls."""
    admin = admin_headers(client)
    with SessionLocal() as db:
        a = db.query(Astrologer).filter(Astrologer.status == "approved").first()
        aid = a.id
        astro_h = {"Authorization": "Bearer " + create_token(a.user)}
        db.query(Astrologer).filter_by(id=aid).update({"is_online": True})
        db.commit()
    cust = login(client, "+919811100091", name="Safety Tester")
    client.patch("/api/me", headers=cust, json={"birth_place": "Delhi", "birth_date": "1990-01-01"})
    limiter.reset("recharge-ip:testclient")
    order = client.post("/api/wallet/recharge", headers=cust, json={"amount_paise": 50000}).json()
    client.post("/api/wallet/verify", headers=cust, json={"razorpay_order_id": order["order_id"], "razorpay_payment_id": "pay_s", "razorpay_signature": "x"})
    c = client.post("/api/consultations", headers=cust, json={"astrologer_id": aid}).json()
    assert "id" in c, c
    cid = c["id"]
    # the customer cannot raise an SOS, and the astrologer cannot file a customer complaint
    assert client.post(f"/api/consultations/{cid}/sos", headers=cust, json={"category": "threat"}).status_code == 403
    assert client.post(f"/api/consultations/{cid}/complaint", headers=astro_h, json={"category": "abuse"}).status_code == 403
    r = client.post(f"/api/consultations/{cid}/sos", headers=astro_h, json={"category": "threat", "note": "Customer threatened me"})
    assert r.status_code == 200 and r.json()["kind"] == "sos" and r.json()["created_at"]
    assert client.post(f"/api/consultations/{cid}/complaint", headers=cust, json={"category": "inappropriate"}).status_code == 200
    queue = client.get("/api/admin/safety?status=open", headers=admin).json()
    mine = [x for x in queue["reports"] if x["consultation_id"] == cid]
    assert [x["kind"] for x in mine] == ["sos", "complaint"]  # SOS first
    done = client.patch(f"/api/admin/safety/{mine[0]['id']}", headers=admin, json={"status": "resolved", "admin_note": "Customer blocked"}).json()
    assert done["status"] == "resolved" and done["resolved_at"]
    assert client.get("/api/admin/safety", headers=cust).status_code == 403
    client.post(f"/api/consultations/{cid}/cancel", headers=cust)
    # a 16-year-old cannot start a call
    teen = login(client, "+919811100092", name="Teen")
    with SessionLocal() as db:
        db.query(User).filter_by(phone="+919811100092").update({"birth_date": f"{date.today().year - 16}-01-01"})
        db.commit()
    r = client.post("/api/consultations", headers=teen, json={"astrologer_id": aid, "kind": "call"})
    assert r.status_code == 403 and "18" in r.json()["detail"]


def test_waitlist_for_busy_astrologer(client):
    from app.models import WaitlistEntry
    from app.routers import waitlist
    adm = admin_headers(client)
    astro = login(client, "9000000004")
    aid = client.get("/api/panel/profile", headers=astro).json()["id"]
    client.post("/api/panel/online", headers=astro, json={"online": True})
    with SessionLocal() as db:  # earlier tests may have left this astrologer mid-session
        for c in db.query(Consultation).filter(Consultation.astrologer_id == aid, Consultation.status.in_(("requested", "connecting", "active"))):
            c.status = "ended"
        db.commit()
    heads = []
    for i, phone in enumerate(("9822200001", "9822200002", "9822200003")):
        h = login(client, phone, name=f"Queue {i}")
        uid = client.get("/api/me", headers=h).json()["id"]
        with SessionLocal() as db:
            db.get(User, uid).birth_date = "1990-01-0" + str(i + 1)
            db.commit()
        client.post(f"/api/admin/users/{uid}/wallet-adjust", headers=adm, json={"amount_paise": 50000, "reason": "test credit"})
        heads.append(h)
    c1, c2, c3 = heads

    # free astrologer, nobody waiting: no queue needed
    r = client.post(f"/api/astrologers/{aid}/waitlist", headers=c2, json={"kind": "chat"})
    assert r.status_code == 409 and "free now" in r.json()["detail"]
    first = client.post("/api/consultations", headers=c1, json={"astrologer_id": aid}).json()
    client.post(f"/api/consultations/{first['id']}/accept", headers=astro)

    # busy: a direct request points to the waitlist; joining gives a place and an estimate
    r = client.post("/api/consultations", headers=c2, json={"astrologer_id": aid})
    assert r.status_code == 409 and "waitlist" in r.json()["detail"]
    p2 = client.post(f"/api/astrologers/{aid}/waitlist", headers=c2, json={"kind": "chat"}).json()
    assert p2["position"] == 1 and p2["wait_minutes"] >= 5 and p2["status"] == "waiting"
    p3 = client.post(f"/api/astrologers/{aid}/waitlist", headers=c3, json={"kind": "chat"}).json()
    assert p3["position"] == 2 and p3["wait_minutes"] > p2["wait_minutes"]
    assert client.post(f"/api/astrologers/{aid}/waitlist", headers=c3, json={"kind": "chat"}).json()["id"] == p3["id"]  # joining twice is a no-op
    other = next(a["id"] for a in client.get("/api/astrologers").json() if a["id"] != aid)
    assert client.post(f"/api/astrologers/{other}/waitlist", headers=c3, json={"kind": "chat"}).status_code == 409  # one queue at a time
    assert next(a for a in client.get("/api/astrologers").json() if a["id"] == aid)["waiting"] == 2
    q = client.get("/api/panel/waitlist", headers=astro).json()["waiting"]
    assert [x["position"] for x in q] == [1, 2] and q[0]["id"] == p2["id"]

    # the session ends: the front of the line is offered the turn, nobody can jump it
    client.post(f"/api/consultations/{first['id']}/end", headers=c1)
    with SessionLocal() as db:
        waitlist.tick(db)
    assert client.get("/api/me/waitlist", headers=c2).json()["entry"]["status"] == "offered"
    assert client.get("/api/me/waitlist", headers=c3).json()["entry"]["position"] == 2
    assert client.post("/api/consultations", headers=c1, json={"astrologer_id": aid}).status_code == 409
    assert "number 2" in client.post("/api/consultations", headers=c3, json={"astrologer_id": aid}).json()["detail"]
    second = client.post("/api/consultations", headers=c2, json={"astrologer_id": aid})
    assert second.status_code == 200
    assert client.get("/api/me/waitlist", headers=c2).json()["entry"] is None
    assert client.get("/api/me/waitlist", headers=c3).json()["entry"]["position"] == 1

    # a turn nobody takes passes on after the hold time
    client.post(f"/api/consultations/{second.json()['id']}/cancel", headers=c2)
    with SessionLocal() as db:
        waitlist.tick(db)
        e = db.query(WaitlistEntry).filter_by(astrologer_id=aid, status="offered").one()
        e.offered_at -= timedelta(minutes=10)
        db.commit()
        waitlist.tick(db)
    assert client.get("/api/me/waitlist", headers=c3).json()["entry"] is None
    with SessionLocal() as db:
        assert db.query(WaitlistEntry).filter_by(astrologer_id=aid, status="expired").count() == 1

    # leaving is always allowed
    assert client.delete("/api/me/waitlist", headers=c3).json()["ok"]
    client.post("/api/panel/online", headers=astro, json={"online": False})


def test_callerdesk_phone_calls(client, monkeypatch):
    """Masked phone calls through CallerDesk: connect, bill on reported talk time, recordings, failures."""
    import json as _json
    from app import callerdesk
    from app.config import settings as cfg
    monkeypatch.setattr(cfg, "telephony_provider", "callerdesk")
    monkeypatch.setattr(cfg, "callerdesk_authcode", "test-auth")
    monkeypatch.setattr(cfg, "callerdesk_deskphone", "08069000000")
    monkeypatch.setattr(cfg, "callerdesk_webhook_token", "hook-secret-123456")
    dialled = []

    class Resp:
        def __init__(self, data): self._d = data
        def json(self): return self._d

    def fake_get(url, params=None, timeout=None):
        if url.endswith("click_to_call_v2"):
            dialled.append(params)
            return Resp({"type": "success", "message": "Call to Customer Initiate Successfully..", "campid": 700 + len(dialled)})
        return Resp({"live_calls": [], "type": "success"})
    monkeypatch.setattr(callerdesk.httpx, "get", fake_get)
    monkeypatch.setattr(callerdesk.httpx, "post", lambda url, data=None, timeout=None: Resp({"result": []}))

    info = client.get("/api/app-info").json()
    assert info["calls_enabled"] and info["call_mode"] == "phone"
    adm = admin_headers(client)
    astro = login(client, "9000000005")
    aid = client.get("/api/panel/profile", headers=astro).json()["id"]
    client.post("/api/panel/online", headers=astro, json={"online": True})
    cust = login(client, "9833300001", name="Phone Caller")
    uid = client.get("/api/me", headers=cust).json()["id"]
    with SessionLocal() as db:
        db.get(User, uid).birth_date = "1988-02-02"
        for c in db.query(Consultation).filter(Consultation.astrologer_id == aid, Consultation.status.in_(("requested", "connecting", "active"))):
            c.status = "ended"
        db.commit()
    client.post(f"/api/admin/users/{uid}/wallet-adjust", headers=adm, json={"amount_paise": 100000, "reason": "test credit"})
    before = client.get("/api/wallet", headers=cust).json()["balance_paise"]

    # the astrologer accepts: CallerDesk rings the astrologer first, then the customer, from the virtual number
    c = client.post("/api/consultations", headers=cust, json={"astrologer_id": aid, "kind": "call"}).json()
    r = client.post(f"/api/consultations/{c['id']}/accept", headers=astro).json()
    assert r["status"] == "connecting" and r["call_mode"] == "phone" and r["call_from"] == "08069000000"
    assert dialled[-1]["calling_party_a"] == "9000000005" and dialled[-1]["calling_party_b"] == "9833300001"
    assert dialled[-1]["deskphone"] == "08069000000" and dialled[-1]["call_from_did"] == 1
    # nobody can "end" a phone call from the app: they hang up the phone
    assert client.post(f"/api/consultations/{c['id']}/end", headers=cust).status_code == 409

    hook = "/api/telephony/callerdesk/hook-secret-123456"
    assert client.post("/api/telephony/callerdesk/wrong", json={"campid": "701"}).status_code == 404
    # live event: billing starts only now
    assert client.post(hook, json={"type": "live_call", "campid": "701", "Status": "ANSWER"}).text == "success"
    assert client.get(f"/api/consultations/{c['id']}", headers=cust).json()["status"] == "active"
    # call report: billed on CallerDesk's talk time (125 s -> 3 started minutes), recording kept
    with SessionLocal() as db:  # the call was placed a few minutes ago (talk time can't exceed that)
        row = db.get(Consultation, c["id"])
        row.voice_connect_started_at = row.requested_at = row.requested_at - timedelta(minutes=5)
        db.commit()
    ist_now = (datetime.utcnow() + timedelta(hours=5, minutes=30)).strftime("%Y-%m-%d %H:%M:%S")
    report = {"type": "call_report", "campid": "701", "Status": "ANSWER", "TalkDuration": "125", "CallDuration": "140",
              "EndTime": ist_now, "CallRecordingUrl": "https://newcallrecords.callerdesk.io/outgoing/test.wav"}
    client.post(hook, json=report)
    done = client.get(f"/api/consultations/{c['id']}", headers=cust).json()
    assert done["status"] == "ended" and done["billed_seconds"] == 125 and done["billed_minutes"] == 3
    assert done["amount_paise"] == 3 * done["rate_paise"]
    after = client.get("/api/wallet", headers=cust).json()["balance_paise"]
    assert after == before - done["amount_paise"]
    assert client.get(f"/api/consultations/{c['id']}", headers=astro).json()["has_recording"]  # kept from the first report
    client.post(hook, content=_json.dumps(report), headers={"content-type": "application/json"})  # replay: no double charge
    assert client.get("/api/wallet", headers=cust).json()["balance_paise"] == after
    # recordings: the astrologer and admins, never the customer
    assert client.get(f"/api/consultations/{c['id']}/recording", headers=cust).status_code == 403
    assert client.get(f"/api/consultations/{c['id']}/recording", headers=astro).json()["url"].endswith("test.wav")
    assert client.get(f"/api/consultations/{c['id']}", headers=astro).json()["has_recording"]

    # an unanswered call (report as GET query, the other format CallerDesk uses) costs nothing
    c2 = client.post("/api/consultations", headers=cust, json={"astrologer_id": aid, "kind": "call"}).json()
    client.post(f"/api/consultations/{c2['id']}/accept", headers=astro)
    client.get(hook, params={"campid": "702", "Status": "NOANSWER", "TalkDuration": "0", "CallDuration": "30", "EndTime": ist_now})
    miss = client.get(f"/api/consultations/{c2['id']}", headers=cust).json()
    assert miss["status"] == "cancelled" and miss["amount_paise"] == 0
    assert client.get("/api/wallet", headers=cust).json()["balance_paise"] == after

    # a report with no live event before it (the webhook for "live" was missed) still bills the talk time
    c5 = client.post("/api/consultations", headers=cust, json={"astrologer_id": aid, "kind": "call"}).json()
    client.post(f"/api/consultations/{c5['id']}/accept", headers=astro)
    with SessionLocal() as db:  # placed a few minutes ago
        row = db.get(Consultation, c5["id"])
        row.voice_connect_started_at = row.requested_at = row.requested_at - timedelta(minutes=5)
        db.commit()
    client.post(hook, json={"type": "call_report", "campid": "703", "Status": "ANSWER", "TalkDuration": "61", "EndTime": ist_now,
                            "CallRecordingUrl": "https://newcallrecords.callerdesk.io/outgoing/c5.wav"})
    c5d = client.get(f"/api/consultations/{c5['id']}", headers=astro).json()
    assert c5d["status"] == "ended" and c5d["billed_minutes"] == 2 and c5d["has_recording"]
    after = client.get("/api/wallet", headers=cust).json()["balance_paise"]

    # CallerDesk refusing the call cancels it cleanly
    monkeypatch.setattr(callerdesk.httpx, "get", lambda url, params=None, timeout=None: Resp({"type": "error", "message": "Insufficient balance"}))
    c3 = client.post("/api/consultations", headers=cust, json={"astrologer_id": aid, "kind": "call"}).json()
    assert client.post(f"/api/consultations/{c3['id']}/accept", headers=astro).status_code == 502
    assert client.get(f"/api/consultations/{c3['id']}", headers=cust).json()["status"] == "cancelled"

    # matching by phone numbers when an event has no campaign id (the live-call API format)
    assert callerdesk.indian_mobile("+91 98333 00001") == "9833300001" and callerdesk.indian_mobile("+14155550100") is None
    # a missed webhook: the live-call API shows the call picked up, the billing loop marks it active and,
    # once the paid time is used, warns both people (CallerDesk can't hang up for us)
    live_rows = []

    def fake_get2(url, params=None, timeout=None):
        if url.endswith("click_to_call_v2"):
            return Resp({"type": "success", "campid": 799})
        return Resp({"live_calls": live_rows, "type": "success"})
    monkeypatch.setattr(callerdesk.httpx, "get", fake_get2)
    r4 = client.post("/api/consultations", headers=cust, json={"astrologer_id": aid, "kind": "call", "spend_limit_paise": 3000})
    assert r4.status_code == 200, r4.text
    c4 = r4.json()
    client.post(f"/api/consultations/{c4['id']}/accept", headers=astro)
    live_rows.append({"msisdn": "09833300001", "member_num": "09000000005", "callstatus": "Picked", "sid_id": "1.2"})
    callerdesk._last.update(live=0.0, report=0.0)
    with SessionLocal() as db:
        callerdesk.tick(db)
    assert client.get(f"/api/consultations/{c4['id']}", headers=cust).json()["status"] == "active"
    backdate(c4["id"], 600)
    with SessionLocal() as db:
        callerdesk.tick(db)
        callerdesk.tick(db)  # warned once only
    msgs = client.get(f"/api/consultations/{c4['id']}/messages", headers=cust).json()
    assert sum("Time limit reached" in m["body"] for m in msgs) == 1
    # talk beyond the limit is not charged: 10 minutes talked, the customer's own limit covers 1
    client.post(hook, json={"type": "call_report", "campid": "799", "Status": "ANSWER", "TalkDuration": "600", "EndTime": ist_now})
    over = client.get(f"/api/consultations/{c4['id']}", headers=cust).json()
    assert over["status"] == "ended" and over["amount_paise"] <= 3000 and over["billed_minutes"] == 1

    # not configured: calls stay off
    monkeypatch.setattr(cfg, "callerdesk_authcode", "")
    assert not client.get("/api/app-info").json()["calls_enabled"]
    client.post("/api/panel/online", headers=astro, json={"online": False})


def test_play_store_review_login_and_deletion_page(client, monkeypatch):
    from app.config import settings as cfg
    from app.models import Ticket
    # store reviewers: a fixed number signs in with a fixed code, no SMS, only when both are configured
    limiter.reset("otp-ip:testclient")
    limiter.reset("verify-ip:testclient")
    monkeypatch.setattr(cfg, "review_login_contacts", "+91 98444 00001")
    monkeypatch.setattr(cfg, "review_login_code", "246810")
    client.post("/api/auth/request-otp", json={"contact": "9844400001", "purpose": "register"})
    r = client.post("/api/auth/verify-otp", json={"contact": "9844400001", "code": "246810", "name": "Play Reviewer", "accept_terms": True})
    assert r.status_code == 200, r.text
    # any other number still gets a random code
    client.post("/api/auth/request-otp", json={"contact": "9844400002"})
    assert client.post("/api/auth/verify-otp", json={"contact": "9844400002", "code": "246810", "name": "X", "accept_terms": True}).status_code == 400
    monkeypatch.setattr(cfg, "review_login_code", "")  # switched off: the fixed code stops working
    client.post("/api/auth/request-otp", json={"contact": "9844400001"})
    assert client.post("/api/auth/verify-otp", json={"contact": "9844400001", "code": "246810"}).status_code == 400

    # public deletion page: same answer whether or not the account exists; a real account gets a ticket
    page = client.get("/api/account-deletion")
    assert page.status_code == 200 and "Delete your AstroPower24 account" in page.text and "Delete account" in page.text
    unknown = client.post("/api/account-deletion", data={"contact": "9899999990", "note": "bye"})
    known = client.post("/api/account-deletion", data={"contact": "9844400001", "note": "please delete"})
    assert unknown.status_code == known.status_code == 200 and "Request received" in known.text
    with SessionLocal() as db:
        uid = db.query(User).filter(User.phone == "+919844400001").one().id
        assert db.query(Ticket).filter_by(user_id=uid, subject="Account deletion request").count() == 1
    client.post("/api/account-deletion", data={"contact": "9844400001"})  # no duplicate ticket
    with SessionLocal() as db:
        assert db.query(Ticket).filter_by(user_id=uid, subject="Account deletion request").count() == 1
    # an admin carries it out: personal data erased, ticket closed
    adm = admin_headers(client)
    assert client.post(f"/api/admin/users/{uid}/delete", headers=adm).json()["ok"]
    with SessionLocal() as db:
        u = db.get(User, uid)
        assert u.phone is None and u.name == "Deleted user"
        assert db.query(Ticket).filter_by(user_id=uid).one().status == "resolved"


def test_callerdesk_only_dials_approved_test_numbers(monkeypatch):
    """While testing on the demo, a number outside CALLERDESK_ONLY_NUMBERS is never dialled."""
    import pytest
    from app import callerdesk
    from app.config import settings as cfg
    dialled = []
    monkeypatch.setattr(callerdesk.httpx, "get", lambda url, params=None, timeout=None:
                        dialled.append(params) or type("R", (), {"json": lambda self: {"type": "success", "campid": 1}})())
    monkeypatch.setattr(cfg, "callerdesk_only_numbers", "9876500001, +91 98765 00002")
    with pytest.raises(callerdesk.CallerDeskError):
        callerdesk.start_call("9000000001", "9876500002")
    assert dialled == []
    assert callerdesk.start_call("9876500001", "919876500002") == "1"
    monkeypatch.setattr(cfg, "callerdesk_only_numbers", "")
    assert callerdesk.start_call("9000000001", "9876500002") == "1"


def test_callerdesk_agents_follow_astrologer_status(client, monkeypatch):
    """Approved astrologers become active CallerDesk agents in the call group; suspension switches them off;
    an "agent inactive" refusal at call time sets the agent up and retries once."""
    from app import callerdesk
    from app.config import settings as cfg
    from app.db import SessionLocal
    from app.models import Astrologer
    monkeypatch.setattr(cfg, "telephony_provider", "callerdesk")
    monkeypatch.setattr(cfg, "callerdesk_authcode", "test-auth")
    monkeypatch.setattr(cfg, "callerdesk_deskphone", "08069000000")
    monkeypatch.setattr(cfg, "callerdesk_webhook_token", "hook-secret-123456")
    members: dict[str, dict] = {}   # number -> member
    group: list[str] = []
    calls = {"refuse_next": 0, "c2c": 0}

    class Resp:
        def __init__(self, data): self._d = data
        def json(self): return self._d

    def fake_post(url, data=None, timeout=None):
        ep = url.rsplit("/", 1)[1]
        if ep == "getmemberlist_V2":
            return Resp({"getmember": list(members.values()), "type": "success"})
        if ep == "addmember_v2":
            m = {"member_id": str(500 + len(members)), "member_name": data["member_name"], "member_num": "0" + data["member_num"],
                 "status": str(data["active"])}
            members[data["member_num"]] = m
            return Resp({"type": "success", "getmember": [m]})
        if ep == "updatemember_v2":
            m = next(m for m in members.values() if m["member_id"] == str(data["member_id"]))
            assert m["member_num"].lstrip("0") == str(data["member_num"]).lstrip("0")
            m["status"] = str(data["status"])
            return Resp({"type": "success"})
        if ep == "getgrouplist_v2":
            return Resp({"type": "success", "grouplist": [{"group_id": "45449", "group_name": "callgroup1"}]})
        if ep == "getgroupbyid_v2":
            by_id = {m["member_id"]: m for m in members.values()}  # the real reply has numbers, not member ids
            return Resp({"group_user_live": [{"group_member_id": str(i), "member_num": by_id[m]["member_num"]} for i, m in enumerate(group)],
                         "group_user_nonlive": []})
        if ep == "updategroup_v2":
            group.append(data["member_id"])
            return Resp({"type": "success"})
        return Resp({"result": []})

    def fake_get(url, params=None, timeout=None):
        if url.endswith("click_to_call_v2"):
            calls["c2c"] += 1
            if calls["refuse_next"]:
                calls["refuse_next"] -= 1
                return Resp({"type": "error", "message": "Agent on break/Inactive. Call not allowed"})
            return Resp({"type": "success", "campid": 900 + calls["c2c"]})
        return Resp({"live_calls": [], "type": "success"})
    monkeypatch.setattr(callerdesk.httpx, "post", fake_post)
    monkeypatch.setattr(callerdesk.httpx, "get", fake_get)

    adm = admin_headers(client)
    astro = login(client, "9000000006")
    aid = client.get("/api/panel/profile", headers=astro).json()["id"]

    # approval (runs after the response) makes them an active agent in the group
    client.post(f"/api/admin/astrologers/{aid}/status", headers=adm, json={"status": "approved"})
    a = client.get(f"/api/admin/astrologers/{aid}", headers=adm).json()
    assert a["callerdesk_state"] == "active" and members["9000000006"]["status"] == "1"
    assert group == [a["callerdesk_member_id"]]
    # repeating is harmless: no second member, no second group entry
    assert client.post(f"/api/admin/astrologers/{aid}/callerdesk-sync", headers=adm).json()["callerdesk_state"] == "active"
    assert len(members) == 1 and len(group) == 1

    # suspension switches the agent off; reinstating switches the same agent back on
    client.post(f"/api/admin/astrologers/{aid}/status", headers=adm, json={"status": "suspended"})
    assert members["9000000006"]["status"] == "2"
    assert client.get(f"/api/admin/astrologers/{aid}", headers=adm).json()["callerdesk_state"] == "inactive"
    client.post(f"/api/admin/astrologers/{aid}/status", headers=adm, json={"status": "approved"})
    assert members["9000000006"]["status"] == "1" and len(members) == 1

    # a new phone number: the new number becomes the agent and the old number's agent is switched off
    with SessionLocal() as db:
        u = db.get(Astrologer, aid).user
        u.phone = "+919000000016"
        db.commit()
    assert client.post(f"/api/admin/astrologers/{aid}/callerdesk-sync", headers=adm).json()["callerdesk_state"] == "active"
    assert members["9000000016"]["status"] == "1" and members["9000000006"]["status"] == "2"
    with SessionLocal() as db:
        u = db.get(Astrologer, aid).user
        u.phone = "+919000000006"
        db.commit()
    client.post(f"/api/admin/astrologers/{aid}/callerdesk-sync", headers=adm)
    assert members["9000000006"]["status"] == "1" and members["9000000016"]["status"] == "2"

    # CallerDesk switched the agent off on its side: the call sets it up again and retries once
    members["9000000006"]["status"] = "2"
    client.post("/api/panel/online", headers=astro, json={"online": True})
    cust = login(client, "9833300077", name="Agent Retry")
    uid = client.get("/api/me", headers=cust).json()["id"]
    from app.models import Consultation, User
    with SessionLocal() as db:
        db.get(User, uid).birth_date = "1988-02-02"
        for c in db.query(Consultation).filter(Consultation.astrologer_id == aid, Consultation.status.in_(("requested", "connecting", "active"))):
            c.status = "ended"
        db.commit()
    client.post(f"/api/admin/users/{uid}/wallet-adjust", headers=adm, json={"amount_paise": 100000, "reason": "test credit"})
    cid = client.post("/api/consultations", headers=cust, json={"astrologer_id": aid, "kind": "call"}).json()["id"]
    calls["refuse_next"] = 1
    r = client.post(f"/api/consultations/{cid}/accept", headers=astro)
    assert r.status_code == 200 and r.json()["status"] == "connecting", r.text
    assert calls["c2c"] == 2 and members["9000000006"]["status"] == "1"
    client.post(f"/api/admin/consultations/{cid}/end", headers=adm)

    # testing guard: numbers outside CALLERDESK_ONLY_NUMBERS are never added as agents
    monkeypatch.setattr(cfg, "callerdesk_only_numbers", "9876500001")
    db = SessionLocal()
    try:
        other = db.query(Astrologer).filter(Astrologer.id != aid, Astrologer.status == "approved").first()
        assert callerdesk.sync_member(db, other).startswith("skipped")
        db.rollback()
    finally:
        db.close()
    counts = client.post("/api/admin/callerdesk/sync-all", headers=adm).json()
    assert counts.get("skipped", 0) >= 1 and len(members) == 2  # the agent plus its switched-off old number


def test_logs_never_hold_url_secrets():
    """The CallerDesk API key (query) and webhook secret (path) are cut out of log lines, like WebSocket tokens."""
    import logging
    from app.logging_filters import RedactCredentials, install
    install()
    assert logging.getLogger("httpx").level >= logging.WARNING  # outgoing request lines are not logged at all
    rec = logging.LogRecord("httpx", logging.WARNING, __file__, 1, "GET %s", ("https://x/api/live_call_v2?authcode=k3y&a=1",), None)
    RedactCredentials().filter(rec)
    assert "k3y" not in rec.getMessage() and "authcode=[REDACTED]" in rec.getMessage()
    rec = logging.LogRecord("uvicorn.access", logging.INFO, __file__, 1, '%s - "%s %s HTTP/%s" %d',
                            ("1.2.3.4", "POST", "/api/telephony/callerdesk/s3cret-token", "1.1", 200), None)
    RedactCredentials().filter(rec)
    assert "s3cret" not in rec.getMessage()


def test_callerdesk_money_edge_cases(client, monkeypatch):
    """Unanswered calls cost nothing even after a live event; a lost report closes the call without charge;
    an older call's report never bills a newer call; impossible talk time is cut to the real elapsed time."""
    from app import callerdesk
    from app.config import settings as cfg
    from app.db import SessionLocal
    from app.models import Consultation, User
    monkeypatch.setattr(cfg, "telephony_provider", "callerdesk")
    monkeypatch.setattr(cfg, "callerdesk_authcode", "test-auth")
    monkeypatch.setattr(cfg, "callerdesk_deskphone", "08069000000")
    monkeypatch.setattr(cfg, "callerdesk_webhook_token", "hook-secret-123456")
    n = {"c": 0}

    class Resp:
        def __init__(self, data): self._d = data
        def json(self): return self._d

    def fake_get(url, params=None, timeout=None):
        if url.endswith("click_to_call_v2"):
            n["c"] += 1
            return Resp({"type": "success", "campid": 4400 + n["c"]})
        return Resp({"live_calls": [], "type": "success"})
    monkeypatch.setattr(callerdesk.httpx, "get", fake_get)
    monkeypatch.setattr(callerdesk.httpx, "post", lambda url, data=None, timeout=None: Resp({"result": [], "getmember": [], "type": "success"}))
    hook = "/api/telephony/callerdesk/hook-secret-123456"
    adm = admin_headers(client)
    astro = login(client, "9000000004")
    aid = client.get("/api/panel/profile", headers=astro).json()["id"]
    client.post("/api/panel/online", headers=astro, json={"online": True})
    cust = login(client, "9833300044", name="Money Edge")
    uid = client.get("/api/me", headers=cust).json()["id"]
    with SessionLocal() as db:
        u = db.get(User, uid); u.birth_date = "1988-02-02"; u.free_minutes_used = True if hasattr(u, "free_minutes_used") else None
        for c in db.query(Consultation).filter(Consultation.astrologer_id == aid, Consultation.status.in_(("requested", "connecting", "active"))):
            c.status = "ended"
        db.commit()
    client.post(f"/api/admin/users/{uid}/wallet-adjust", headers=adm, json={"amount_paise": 100000, "reason": "test credit"})
    wallet = lambda: client.get("/api/wallet", headers=cust).json()["balance_paise"]

    def place(minutes_ago=0):
        cid = client.post("/api/consultations", headers=cust, json={"astrologer_id": aid, "kind": "call"}).json()["id"]
        assert client.post(f"/api/consultations/{cid}/accept", headers=astro).status_code == 200
        if minutes_ago:
            with SessionLocal() as db:
                row = db.get(Consultation, cid)
                row.voice_connect_started_at = row.requested_at = row.requested_at - timedelta(minutes=minutes_ago)
                db.commit()
        return cid, str(4400 + n["c"])

    def ist(dt):
        return (dt + timedelta(hours=5, minutes=30)).strftime("%Y-%m-%d %H:%M:%S")

    # 1. the astrologer's leg was picked (live event), the customer never answered: nothing charged
    before = wallet()
    cid, camp = place(minutes_ago=3)
    client.post(hook, json={"type": "live_call", "campid": camp, "Status": "PICKED"})
    assert client.get(f"/api/consultations/{cid}", headers=cust).json()["status"] == "active"
    client.post(hook, json={"type": "call_report", "campid": camp, "Status": "NOANSWER", "TalkDuration": "0", "EndTime": ist(datetime.utcnow())})
    c1 = client.get(f"/api/consultations/{cid}", headers=cust).json()
    assert c1["status"] == "cancelled" and wallet() == before

    # 2. no report ever arrives: after the wait the call is closed without charge, even though it was live
    cid, camp = place(minutes_ago=200)
    client.post(hook, json={"type": "live_call", "campid": camp, "Status": "PICKED"})
    with SessionLocal() as db:
        callerdesk.tick(db)
    assert client.get(f"/api/consultations/{cid}", headers=cust).json()["status"] == "cancelled" and wallet() == before

    # 3. an earlier call's report (matched by numbers, no campid) does not bill the call that is ringing now
    cid, camp = place()
    old_start = datetime.utcnow() - timedelta(minutes=30)
    with SessionLocal() as db:
        callerdesk.handle_event(db, {"caller_num": "9833300044", "receiver_num": "9000000004", "talk_duration": "600",
                                     "startdatetime": ist(old_start), "enddatetime": ist(old_start + timedelta(minutes=10))})
        db.commit()
    assert client.get(f"/api/consultations/{cid}", headers=cust).json()["status"] == "connecting" and wallet() == before

    # 4. a report claiming more talk than time has passed is cut to the real time
    client.post(hook, json={"type": "live_call", "campid": camp, "Status": "ANSWER"})
    client.post(hook, json={"type": "call_report", "campid": camp, "Status": "ANSWER", "TalkDuration": "99999", "EndTime": ist(datetime.utcnow())})
    c4 = client.get(f"/api/consultations/{cid}", headers=cust).json()
    assert c4["status"] == "ended" and c4["billed_seconds"] < 120



def test_payout_cannot_exceed_unpaid_earnings(client):
    """If earnings drop after a payout request (e.g. a refund), approving it is refused; approving twice is refused."""
    from app.models import Astrologer
    astro = login(client, "9000022335", role="astrologer", name="Payout Guard", **ASTRO_SIGNUP)
    profile = {"display_name": "Payout Guard Expert", "skills": ["Tarot"], "languages": ["Hindi"], "experience_years": 4,
               "chat_rate_paise": 1800, "call_rate_paise": 2200, "kyc_id_type": "PAN", "kyc_id_number": "PAYGD1234F",
               "bank_account": "222233334444", "bank_ifsc": "SBIN0000001"}
    assert client.put("/api/panel/profile", headers=astro, json=profile).status_code == 200
    adm = admin_headers(client)
    aid = next(a["id"] for a in client.get("/api/admin/astrologers?status=pending", headers=adm).json() if a["display_name"] == "Payout Guard Expert")
    client.post(f"/api/admin/astrologers/{aid}/status", headers=adm, json={"status": "approved"})
    with SessionLocal() as db:
        db.get(Astrologer, aid).earnings_paise = 30000
        db.commit()
    assert client.post("/api/panel/payouts", headers=astro, json={"amount_paise": 25000}).status_code == 200
    pid = next(p for p in client.get("/api/admin/payouts", headers=adm).json() if p["astrologer_id"] == aid)["id"]
    with SessionLocal() as db:  # a refund took ₹100 back after the request
        db.get(Astrologer, aid).earnings_paise = 20000
        db.commit()
    r = client.post(f"/api/admin/payouts/{pid}", headers=adm, json={"status": "paid", "note": "x"})
    assert r.status_code == 409
    with SessionLocal() as db:
        assert db.get(Astrologer, aid).paid_out_paise == 0
    assert client.post(f"/api/admin/payouts/{pid}", headers=adm, json={"status": "rejected", "note": "re-request"}).status_code == 200
    assert client.post(f"/api/admin/payouts/{pid}", headers=adm, json={"status": "paid", "note": "x"}).status_code == 409


def test_otp_attempt_cap_and_keyless_demo(client, monkeypatch):
    """The wrong-code cap holds (the count is kept in SQL), and without DEMO_KEY demo helpers only answer locally."""
    from app.routers import auth as auth_router
    from app.config import settings as cfg
    login(client, "9876511111")  # an existing account, so the code itself is checked
    client.post("/api/auth/request-otp", json={"contact": "9876511111"})
    for _ in range(cfg.otp_max_attempts):
        assert client.post("/api/auth/verify-otp", json={"contact": "9876511111", "code": "000001"}).status_code == 400
    r = client.post("/api/auth/verify-otp", json={"contact": "9876511111", "code": "000001"})
    assert "Too many" in r.json()["detail"]
    monkeypatch.setattr(cfg, "demo_key", "")
    monkeypatch.setattr(auth_router, "client_ip", lambda request: "203.0.113.5")
    assert client.post("/api/auth/demo-login", json={"who": "admin"}).status_code == 404
    monkeypatch.setattr(auth_router, "client_ip", lambda request: "127.0.0.1")
    assert client.post("/api/auth/demo-login", json={"who": "customer"}).status_code in (200, 404)  # allowed locally



def test_websocket_closes_after_sign_out_everywhere(client):
    """An open live connection stops working once the account signs out everywhere (or is blocked)."""
    import pytest
    from starlette.websockets import WebSocketDisconnect
    headers = login(client, "9876522222")
    token = headers["Authorization"].split()[1]
    with client.websocket_connect(f"/api/ws?token={token}") as ws:
        ws.send_text('{"type":"ping"}')  # still valid: stays open
        assert client.post("/api/auth/logout-all", headers=headers).status_code == 200
        ws.send_text('{"type":"ping"}')
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_text()
        assert closed.value.code == 4401


def test_phone_change_needs_code_sent_to_new_number(client):
    """A signed-in user changes their mobile only with the code sent to the new number; the code can't sign anyone in."""
    limiter.reset("otp-ip:testclient")
    astro = login(client, "9000000021", role="astrologer", name="Phone Changer", **ASTRO_SIGNUP)
    login(client, "9000000022")  # someone else already has this number
    # same number, someone else's number, and an email are refused before any code is sent
    assert client.post("/api/auth/phone/request", headers=astro, json={"phone": "9000000021"}).status_code == 400
    assert client.post("/api/auth/phone/request", headers=astro, json={"phone": "9000000022"}).status_code == 400
    assert client.post("/api/auth/phone/request", headers=astro, json={"phone": "someone@example.com"}).status_code == 400
    r = client.post("/api/auth/phone/request", headers=astro, json={"phone": "9000000023"})
    assert r.status_code == 200, r.text
    code = r.json()["dev_code"]
    # the change code is not a sign-in code for the new number
    assert client.post("/api/auth/verify-otp", json={"contact": "9000000023", "code": code, "accept_terms": True}).status_code == 400
    wrong = "000000" if code != "000000" else "111111"
    assert client.post("/api/auth/phone/verify", headers=astro, json={"phone": "9000000023", "code": wrong}).status_code == 400
    r = client.post("/api/auth/phone/verify", headers=astro, json={"phone": "9000000023", "code": code})
    assert r.status_code == 200 and r.json()["user"]["phone"] == "+919000000023"
    # the old session is signed out (tokens are tied to the number); the fresh token works
    assert client.get("/api/me", headers=astro).status_code == 401
    astro = {"Authorization": f"Bearer {r.json()['token']}"}
    assert client.get("/api/me", headers=astro).json()["phone"] == "+919000000023"
    # a used code can't be replayed
    assert client.post("/api/auth/phone/verify", headers=astro, json={"phone": "9000000023", "code": code}).status_code == 400
    # the attempt cap holds: after too many wrong codes even the right one is refused
    code2 = client.post("/api/auth/phone/request", headers=astro, json={"phone": "9000000024"}).json()["dev_code"]
    bad = "000000" if code2 != "000000" else "111111"
    for _ in range(5):
        client.post("/api/auth/phone/verify", headers=astro, json={"phone": "9000000024", "code": bad})
    assert client.post("/api/auth/phone/verify", headers=astro, json={"phone": "9000000024", "code": code2}).status_code == 400
    assert client.get("/api/me", headers=astro).json()["phone"] == "+919000000023"


def test_testimonials_are_admin_only_labelled_and_not_ratings(client):
    """Admins add testimonials from an astrologer's past clients (with consent); everyone can read them; they never
    touch the rating; contact details are hidden; astrologers and customers can't add or remove them."""
    adm = admin_headers(client)
    astro = login(client, "9000000031", role="astrologer", name="Testimonial Expert", **ASTRO_SIGNUP)
    aid = client.get("/api/panel/profile", headers=astro).json()["id"]
    client.post(f"/api/admin/astrologers/{aid}/status", headers=adm, json={"status": "approved"})
    before = client.get(f"/api/astrologers/{aid}").json()
    body = {"author": "Priya", "place": "Pune", "text": "Clear guidance on my career change. Call me on 9876543210.",
            "source": "WhatsApp message"}
    assert client.post(f"/api/admin/astrologers/{aid}/testimonials", headers=adm, json=body).status_code == 400  # no consent
    r = client.post(f"/api/admin/astrologers/{aid}/testimonials", headers=adm, json={**body, "consent": True})
    assert r.status_code == 200 and "9876543210" not in r.json()["text"]
    tid = r.json()["id"]
    for who in (astro, login(client, "9000000032")):
        assert client.post(f"/api/admin/astrologers/{aid}/testimonials", headers=who, json={**body, "consent": True}).status_code in (401, 403)
        assert client.delete(f"/api/admin/testimonials/{tid}", headers=who).status_code in (401, 403)
    shown = client.get(f"/api/astrologers/{aid}/testimonials").json()
    assert [t["author"] for t in shown] == ["Priya"] and shown[0]["source"] == "WhatsApp message"
    after = client.get(f"/api/astrologers/{aid}").json()
    assert (after["rating_avg"], after["rating_count"]) == (before["rating_avg"], before["rating_count"])
    assert client.delete(f"/api/admin/testimonials/{tid}", headers=adm).status_code == 200
    assert client.get(f"/api/astrologers/{aid}/testimonials").json() == []


def test_birth_details_need_a_place_and_time_may_be_unknown(client):
    cust = login(client, "+919000077001")
    assert client.patch("/api/me", headers=cust, json={"birth_date": "1991-07-07"}).status_code == 400  # no place
    assert client.patch("/api/me", headers=cust, json={"birth_date": "1991-07-07", "birth_place": " "}).status_code == 400
    r = client.patch("/api/me", headers=cust, json={"birth_date": "1991-07-07", "birth_time": None, "birth_place": "Chennai"})
    assert r.status_code == 200 and r.json()["birth_time"] is None and r.json()["birth_place"] == "Chennai"
    r = client.patch("/api/me", headers=cust, json={"birth_time": "18:30"})  # "6:30 PM" from the app
    assert r.status_code == 200 and r.json()["birth_time"] == "18:30"
    assert client.patch("/api/me", headers=cust, json={"birth_place": ""}).status_code == 400  # can't clear it later


def test_incoming_call_rings_phones(client, monkeypatch):
    """Call requests ring call-capable phones (iOS VoIP, Android data message) instead of a plain notification."""
    from app import notify
    monkeypatch.setattr(notify.settings, "push_enabled", True)
    voip, android, plain = [], [], []
    monkeypatch.setattr(notify, "deliver_voip", lambda msgs: voip.extend(msgs))
    monkeypatch.setattr(notify, "deliver_fcm_call", lambda msgs: android.extend(msgs))
    monkeypatch.setattr(notify, "deliver_fcm", lambda msgs: plain.extend(msgs))
    monkeypatch.setattr(notify.threading, "Thread", lambda target, args, daemon: type("T", (), {"start": lambda self: target(*args)})())
    astro = login(client, "9000000005")
    ios_token, android_token = "ab" * 32, "fcm-call-token_" + "x" * 30
    assert client.post("/api/me/push-token", headers=astro, json={"token": ios_token, "platform": "android", "provider": "apns-voip"}).status_code == 422
    assert client.post("/api/me/push-token", headers=astro, json={"token": "not hex", "platform": "ios", "provider": "apns-voip"}).status_code == 422
    assert client.post("/api/me/push-token", headers=astro, json={"token": ios_token, "platform": "ios", "provider": "apns-voip"}).status_code == 200
    assert client.post("/api/me/push-token", headers=astro, json={"token": android_token, "platform": "android", "provider": "fcm-call"}).status_code == 200
    a5 = client.get("/api/panel/profile", headers=astro).json()
    client.post("/api/panel/online", headers=astro, json={"online": True})
    cust = login(client, "9811155577", name="Caller")
    client.patch("/api/me", headers=cust, json={"birth_place": "Delhi", "birth_date": "1990-02-02"})
    uid = client.get("/api/me", headers=cust).json()["id"]
    client.post(f"/api/admin/users/{uid}/wallet-adjust", headers=admin_headers(client), json={"amount_paise": 50000, "reason": "test credit"})
    # a chat request is an ordinary notification: no ringing
    chat = client.post("/api/consultations", headers=cust, json={"astrologer_id": a5["id"], "kind": "chat"}).json()
    assert not voip and not android and plain and plain[-1]["to"] == android_token
    client.post(f"/api/consultations/{chat['id']}/cancel", headers=cust)
    assert not voip and not android  # cancelling a chat request has nothing to stop
    plain.clear()
    # a call request rings both phones, and the call-capable Android phone gets no second notification
    r = client.post("/api/consultations", headers=cust, json={"astrologer_id": a5["id"], "kind": "call"})
    assert r.status_code == 200, r.text
    call = r.json()
    expected = {"type": "call_request", "consultation_id": str(call["id"]), "caller_name": "Caller"}
    assert voip == [{"to": ios_token, "user_id": voip[0]["user_id"], "payload": expected}]
    assert android == [{"to": android_token, "user_id": android[0]["user_id"], "data": expected}]
    assert not plain
    # the customer gives up: the ringing stops
    client.post(f"/api/consultations/{call['id']}/cancel", headers=cust)
    assert voip[-1]["payload"] == {"type": "call_cancel", "consultation_id": str(call["id"])}
    assert android[-1]["data"] == {"type": "call_cancel", "consultation_id": str(call["id"])}
    # nobody answers: the ringing stops too
    call = client.post("/api/consultations", headers=cust, json={"astrologer_id": a5["id"], "kind": "call"}).json()
    from app.main import stop_ringing  # noqa: F401  (the billing loop sends the cancel; check the rule it uses)
    with SessionLocal() as db:
        row = db.get(Consultation, call["id"])
        row.requested_at -= timedelta(seconds=120)
        db.commit()
        changed = expire_and_cutoff(db)
        assert any(c.id == call["id"] and c.status == "missed" for c in changed)
