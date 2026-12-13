"""Create the first admin and, in development, a realistic set of demo data.

The demo set is only written into an empty database (``./demo.sh --fresh``), never in production:
ten experts (two still awaiting approval, one suspended), a dozen customers, two weeks of finished
consultations with chat transcripts, reviews and remedies, recharges, refunds, support tickets and payouts —
enough for every admin, astrologer and customer screen to look lived-in.
"""
import random
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from .config import settings
from .models import (
    AuditLog, Astrologer, Consultation, FamilyProfile, Favorite, Message, Payout, Review, Ticket, User, WalletTxn, utcnow,
)
from .crypto import encrypt_text
from .security import hash_password

# name, skills, languages, years, chat rate (paise), call rate, rating, bio, topics, photo
SAMPLE_ASTROLOGERS = [
    ("Acharya Arjun Sharma", ["Vedic", "KP"], ["Hindi", "English"], 12, 2000, 2500, 4.9,
     "Personalised career and relationship guidance rooted in classical Parashari astrology.",
     ["Marriage", "Career", "Family"], 12),
    ("Meera Iyer", ["Tarot", "Numerology"], ["English", "Tamil"], 8, 2500, 3000, 4.9,
     "Intuitive tarot reader helping you find clarity in love, career and life decisions.",
     ["Money", "Business", "Career"], 47),
    ("Guru Prakash", ["Numerology", "Vastu"], ["Hindi", "Gujarati"], 15, 1500, 2000, 4.8,
     "Numerology and Vastu remedies for business growth and harmony at home.",
     ["Love", "Marriage", "Family"], 59),
    ("Pandit Raghav Mishra", ["Vedic", "Prashna", "Lal Kitab"], ["Hindi"], 20, 3000, 3500, 4.9,
     "Two decades of horoscope reading, Prashna kundli and Lal Kitab remedies.",
     ["Career", "Education", "Health"], 68),
    ("Dr. Kavya Nair", ["Vedic", "Nadi"], ["Malayalam", "English", "Tamil"], 10, 2200, 2800, 4.7,
     "Nadi astrology and marriage compatibility specialist.",
     ["Love", "Marriage", "Money"], 45),
    ("Siddharth Joshi", ["KP", "Palmistry"], ["Marathi", "Hindi", "English"], 6, 1200, 1500, 4.6,
     "KP system predictions with practical timelines for jobs and finance.",
     ["Career", "Money", "Legal"], 33),
    ("Rukmini Devi", ["Vedic", "Vastu"], ["Telugu", "Hindi", "English"], 18, 2800, 3200, 4.8,
     "Muhurta and Vastu for weddings, housewarming and new ventures.",
     ["Marriage", "Business", "Family"], 32),
    ("Harpreet Singh Bedi", ["Tarot", "Reiki"], ["Punjabi", "Hindi", "English"], 5, 1000, 1400, 4.5,
     "Gentle tarot guidance and healing for relationships and peace of mind.",
     ["Love", "Health", "Family"], 15),
    ("Jyotishi Anil Kulkarni", ["Vedic", "KP", "Prashna"], ["Marathi", "Hindi"], 25, 3500, 4000, 4.9,
     "Senior Jyotishi: precise timing of events for career, property and legal matters.",
     ["Career", "Legal", "Education"], 60),
    ("Nandini Rao", ["Numerology", "Tarot"], ["Kannada", "English"], 4, 900, 1200, 4.4,
     "Name numerology and quick tarot answers for students and young professionals.",
     ["Education", "Career", "Love"], 44),
]

# Applicants waiting for the admin, and one suspended profile, so the Experts filters aren't empty.
PENDING_ASTROLOGERS = [
    ("Vikram Bhatt", ["Vedic", "Lal Kitab"], ["Hindi", "English"], 7, 1800, 2200,
     "Lal Kitab remedies and yearly predictions.", ["Money", "Career", "Family"], 51, True),
    ("Sunita Agarwal", ["Tarot"], ["Hindi"], 3, 800, 1000,
     "Tarot for love and relationships.", ["Love", "Marriage"], 26, False),
]
SUSPENDED_ASTROLOGER = ("Rohit Verma", ["Palmistry"], ["Hindi", "English"], 9, 1600, 2000,
                        "Palm reading and face reading.", ["Career", "Health"], 53)

# name, gender, birth date, time, place, wallet (paise), joined days ago
SAMPLE_CUSTOMERS = [
    ("Rahul Verma", "male", "1991-03-22", "14:20", "Delhi, India", 120000, 41),
    ("Priya Menon", "female", "1994-11-05", "03:10", "Kochi, India", 45000, 36),
    ("Amit Patel", "male", "1988-07-19", "22:05", "Ahmedabad, India", 8000, 30),
    ("Sneha Kulkarni", "female", "1998-01-30", "09:55", "Pune, India", 230000, 27),
    ("Karthik Raman", "male", "1985-12-12", "17:40", "Chennai, India", 0, 22),
    ("Divya Reddy", "female", "1993-05-08", "11:25", "Hyderabad, India", 56000, 18),
    ("Manish Gupta", "male", "1979-09-27", "05:15", "Lucknow, India", 310000, 15),
    ("Pooja Shah", "female", "1996-04-02", "19:30", "Surat, India", 15000, 11),
    ("Arjun Nair", "male", "2001-10-16", "08:00", "Thiruvananthapuram, India", 70000, 7),
    ("Neha Joshi", "female", "1990-02-14", "23:45", "Jaipur, India", 25000, 3),
    ("Suresh Babu", "male", "1975-06-30", None, "Coimbatore, India", 0, 1),
]

# Chat openers and replies, picked by the consultation's topic so transcripts read naturally.
QUESTIONS = {
    "Marriage": "Namaste. My family is looking at proposals — when is marriage likely for me?",
    "Love": "I've been seeing someone for two years. Is this relationship going to last?",
    "Career": "I'm stuck in the same role for three years. Should I change jobs this year?",
    "Money": "Money comes and goes quickly. Is there any yoga for savings in my chart?",
    "Health": "My mother has had health trouble since last year. Any period I should be careful about?",
    "Family": "There is constant tension at home with my in-laws. What does my chart say?",
    "Education": "I'm preparing for UPSC. Will I clear it this attempt?",
    "Business": "I want to start a cloud-kitchen business with a friend. Is partnership good for me?",
    "Legal": "A property case has been dragging on for years. When will it settle?",
}
ANSWERS = [
    "Thank you for the details. Let me look at your chart for a moment.",
    "Your 7th house lord is well placed. The period from Feb to June next year is very supportive.",
    "Jupiter's transit over your 10th house favours a change, but wait until after the Saturn retrograde ends.",
    "Avoid lending money in the current Rahu period — it rarely comes back.",
    "This is a Shani sade-sati phase; patience and discipline will bring results.",
    "I'd suggest a small remedy. I'm adding it to your notes so you can follow it later.",
    "Yes, this looks positive. Keep your efforts steady, and the result will follow by year end.",
]
REMEDIES = [
    "Chant 'Om Namah Shivaya' 108 times every Monday morning.\nDonate black sesame on Saturdays.\nWear a copper ring on the ring finger (after I confirm the chart).",
    "Offer water to the Sun every morning at sunrise.\nKeep the north-east corner of your home clutter-free.\nAvoid starting new work on Tuesdays this month.",
    "Feed a cow on Thursdays.\nKeep a small yellow cloth with turmeric in your purse.\nRecite Vishnu Sahasranama on Thursdays.",
    "Light a ghee lamp in the evening facing east.\nAvoid wearing black on Saturdays for six weeks.\nHelp an elderly person each week.",
]
REVIEWS = [
    (5, "Very accurate and calm. Explained everything clearly."),
    (5, "Predicted my job change month correctly last time. Highly recommend."),
    (4, "Good reading, slightly fast. Remedies were simple to follow."),
    (5, "Felt much lighter after the session. Thank you!"),
    (4, "Helpful and practical, no fear-mongering."),
    (3, "Decent, but took a while to reply at the start."),
    (5, "Spoke in Tamil which made it so easy for my mother."),
    (5, "Patient, kind and detailed. Will consult again."),
]
TICKETS = [
    ("Chat ended on its own", "My chat ended after 6 minutes even though I had balance. Please check.", "open", True, ""),
    ("Invoice for last recharge", "I need a GST invoice for the ₹1,000 recharge for my office reimbursement.", "open", False, ""),
    ("Could not hear on call", "The voice call connected but I couldn't hear the astrologer.", "resolved", False,
     "Sorry about that. We've refunded the call to your wallet and the issue is fixed. Please try again."),
]
RECHARGE_PACKS = [10000, 20000, 50000, 100000]


def _rng() -> random.Random:
    return random.Random(24)  # the same demo every time, so screenshots and walkthroughs match


def _astrologer(db: Session, i: int, name, skills, langs, yrs, chat, call, bio, topics, photo, *, status, online, rating=0.0):
    u = User(role="astrologer", phone=f"+9190000000{i:02d}", name=name, created_at=utcnow() - timedelta(days=120 - i * 6))
    db.add(u)
    db.flush()
    a = Astrologer(user_id=u.id, display_name=name, skills=skills, languages=langs, topics=topics,
                   experience_years=yrs, chat_rate_paise=chat, call_rate_paise=call, bio=bio,
                   status=status, is_online=online, rating_avg=rating, rating_count=0,
                   photo_url=f"https://i.pravatar.cc/300?img={photo}", created_at=u.created_at,
                   bank_account=encrypt_text(f"0001112223{i:02d}"), bank_ifsc="HDFC0000001",
                   kyc_id_type="PAN", kyc_id_number=encrypt_text(f"ABCPS{1230 + i}K"))
    db.add(a)
    db.flush()
    return a


def _consultation(db: Session, rng: random.Random, customer: User, astro: Astrologer, when, *, kind="chat",
                  minutes=None, topic=None, refunded=False, review=True, remedies=False, commission=40.0):
    """A finished, billed consultation with a transcript, back-dated to `when`."""
    minutes = minutes or rng.choice([4, 6, 8, 11, 15, 22])
    rate = astro.call_rate_paise if kind == "call" else astro.chat_rate_paise
    amount = minutes * rate
    share = int(round(amount * (100 - commission) / 100))
    c = Consultation(customer_id=customer.id, astrologer_id=astro.id, kind=kind, status="ended", rate_paise=rate,
                     commission_percent=commission, requested_at=when - timedelta(seconds=40), started_at=when,
                     ended_at=when + timedelta(minutes=minutes), end_reason="customer", billed_seconds=minutes * 60,
                     billed_minutes=minutes, amount_paise=amount, astrologer_share_paise=share, refunded=refunded,
                     created_at=when - timedelta(seconds=40))
    db.add(c)
    db.flush()
    topic = topic or rng.choice(astro.topics or list(QUESTIONS))
    lines = [(customer.id, QUESTIONS[topic])]
    for k, reply in enumerate(rng.sample(ANSWERS, 3)):
        lines.append((astro.user_id, reply))
        if k == 0:
            lines.append((customer.id, f"Born {customer.birth_date} at {customer.birth_time or 'unknown time'}, {customer.birth_place}."))
    lines.append((customer.id, "Thank you so much, this helps a lot."))
    lines.append((None, f"Consultation ended (customer). {minutes} min. Charged ₹{amount / 100:.2f}."))
    for k, (sender, body) in enumerate(lines):
        db.add(Message(consultation_id=c.id, sender_id=sender, body=body, created_at=when + timedelta(seconds=25 * k)))
    # Ledger: the customer paid, the astrologer earned.
    txn = WalletTxn(user_id=customer.id, amount_paise=-amount, balance_after=0, kind="consultation",
                    description=f"{kind.title()} with {astro.display_name} ({minutes} min)", ref=f"consult:{c.id}",
                    created_at=c.ended_at)
    db.add(txn)
    astro.total_minutes += minutes
    if refunded:
        db.add(WalletTxn(user_id=customer.id, amount_paise=amount, balance_after=0, kind="refund",
                         description=f"Refund for consultation #{c.id}", ref=f"refund:{c.id}",
                         created_at=c.ended_at + timedelta(hours=3)))
        db.add(AuditLog(actor_id=None, action="consultation.refund", created_at=c.ended_at + timedelta(hours=3),
                        detail={"consultation_id": c.id, "amount_paise": amount, "note": "Audio problem on call"}))
    else:
        astro.earnings_paise += share
    if remedies:
        c.remedies = rng.choice(REMEDIES)
    if review and not refunded:
        rating, comment = rng.choice(REVIEWS)
        db.add(Review(consultation_id=c.id, astrologer_id=astro.id, customer_id=customer.id, rating=rating,
                      comment=comment, created_at=c.ended_at + timedelta(minutes=2)))
        astro.rating_count += 1
        astro.rating_avg = round((astro.rating_avg * (astro.rating_count - 1) + rating) / astro.rating_count, 2)
    return c


def _settle_ledger(db: Session, user: User, target: int | None = None) -> None:
    """Replay the back-dated ledger in time order so every running balance and the cached wallet agree.

    A wallet can never have gone below zero, so if the invented history overspends, a welcome bonus
    dated before the first entry covers it; `target` adds a final credit so the balance lands on a round number.
    """
    txns = db.query(WalletTxn).filter_by(user_id=user.id).order_by(WalletTxn.created_at, WalletTxn.id).all()
    low, bal = 0, 0
    for t in txns:
        bal += t.amount_paise
        low = min(low, bal)
    if low < 0:
        bonus = (-low + 9999) // 10000 * 10000
        db.add(WalletTxn(user_id=user.id, amount_paise=bonus, balance_after=0, kind="bonus", description="Welcome bonus",
                         ref=f"demo-bonus-{user.id}", created_at=(txns[0].created_at if txns else utcnow()) - timedelta(hours=1)))
        bal += bonus
    if target is not None and bal != target:
        db.add(WalletTxn(user_id=user.id, amount_paise=target - bal, balance_after=0, kind="bonus", description="Demo balance",
                         ref=f"demo-topup-{user.id}", created_at=utcnow() - timedelta(minutes=30)))
    db.flush()
    bal = 0
    for t in db.query(WalletTxn).filter_by(user_id=user.id).order_by(WalletTxn.created_at, WalletTxn.id):
        bal += t.amount_paise
        t.balance_after = bal
    user.wallet_paise = bal


def seed_demo(db: Session) -> None:
    rng = _rng()
    now = utcnow()

    # ---- Experts ----
    astros = []
    for i, (name, skills, langs, yrs, chat, call, rating, bio, topics, photo) in enumerate(SAMPLE_ASTROLOGERS, start=1):
        a = _astrologer(db, i, name, skills, langs, yrs, chat, call, bio, topics, photo, status="approved", online=i <= 6, rating=rating)
        # A believable review history: the seeded reviews below nudge the average, they don't define it.
        a.rating_count = 60 + i * 23
        astros.append(a)
    for j, (name, skills, langs, yrs, chat, call, bio, topics, photo, kyc_done) in enumerate(PENDING_ASTROLOGERS, start=len(astros) + 1):
        a = _astrologer(db, j, name, skills, langs, yrs, chat, call, bio, topics, photo, status="pending", online=False)
        a.created_at = now - timedelta(days=2 - (j - len(astros)), hours=5)
        if not kyc_done:
            a.kyc_id_number, a.bank_account, a.bank_ifsc = "", "", ""
    name, skills, langs, yrs, chat, call, bio, topics, photo = SUSPENDED_ASTROLOGER
    _astrologer(db, len(astros) + 3, name, skills, langs, yrs, chat, call, bio, topics, photo, status="suspended", online=False)

    # ---- Customers ----
    demo = User(role="customer", phone="+919999999999", name="Ananya", gender="female",
                birth_date="1996-08-14", birth_time="06:45", birth_place="Mumbai, India",
                terms_accepted_at=now - timedelta(days=45), created_at=now - timedelta(days=45))
    db.add(demo)
    customers = [demo]
    for k, (cname, gender, bdate, btime, place, _wallet, days) in enumerate(SAMPLE_CUSTOMERS, start=1):
        u = User(role="customer", phone=f"+9198{10000000 + k * 137:08d}", name=cname, gender=gender, birth_date=bdate,
                 birth_time=btime, birth_place=place, terms_accepted_at=now - timedelta(days=days),
                 created_at=now - timedelta(days=days, hours=rng.randint(1, 20)))
        db.add(u)
        customers.append(u)
    db.flush()

    # Recharges: everyone topped up at least once; the demo customer a few times.
    # The demo customer's recharges and sessions below add up to exactly ₹650, the balance the walkthrough expects.
    recharges = {demo.id: [(50000, 20, "Recharge ₹500 (test mode)", "recharge"), (100000, 9, "Recharge ₹1,000 (test mode)", "recharge")]}
    for u, (_n, _g, _d, _t, _p, wallet, days) in zip(customers[1:], SAMPLE_CUSTOMERS):
        packs = [rng.choice(RECHARGE_PACKS) for _ in range(rng.randint(1, 3))]
        recharges[u.id] = [(p, days - i * max(1, days // 4), f"Recharge ₹{p // 100:,} (test mode)", "recharge") for i, p in enumerate(packs)]
    for u in customers:
        for amount, days_ago, desc, kind in recharges[u.id]:
            db.add(WalletTxn(user_id=u.id, amount_paise=amount, balance_after=0, kind=kind, description=desc,
                             ref=f"demo-{kind}-{u.id}-{days_ago}", created_at=now - timedelta(days=days_ago, hours=rng.randint(0, 12))))

    # ---- Two weeks of consultations ----
    busy = [a for a in astros if a.status == "approved"]
    for day in range(14, 0, -1):
        for _ in range(rng.randint(2, 4)):
            cust = rng.choice(customers[1:])
            when = now - timedelta(days=day, hours=rng.randint(2, 14), minutes=rng.randint(0, 59))
            _consultation(db, rng, cust, rng.choice(busy), when, kind=rng.choice(["chat", "chat", "chat", "call"]),
                          remedies=rng.random() < 0.3, review=rng.random() < 0.8)
    # Today: a few finished sessions so the admin's "today" revenue isn't zero.
    for mins in (150, 95, 40):
        _consultation(db, rng, rng.choice(customers[1:]), rng.choice(busy), now - timedelta(minutes=mins), minutes=rng.choice([5, 8, 12]))
    # The demo customer's own history: Arjun twice (with remedies), Meera, Kavya; one refunded call.
    _consultation(db, rng, demo, astros[0], now - timedelta(days=12, hours=4), topic="Career", minutes=15, remedies=True)
    _consultation(db, rng, demo, astros[1], now - timedelta(days=8, hours=9), topic="Money", minutes=10)
    _consultation(db, rng, demo, astros[4], now - timedelta(days=5, hours=6), kind="call", topic="Marriage", minutes=3,
                  refunded=True, review=False)
    _consultation(db, rng, demo, astros[0], now - timedelta(days=2, hours=3), topic="Family", minutes=15, remedies=True)
    # One request the astrologer never answered, so History shows a non-billed outcome too.
    db.add(Consultation(customer_id=demo.id, astrologer_id=astros[3].id, kind="chat", status="missed", rate_paise=astros[3].chat_rate_paise,
                        commission_percent=40.0, requested_at=now - timedelta(days=9, hours=2), end_reason="timeout",
                        created_at=now - timedelta(days=9, hours=2)))
    db.flush()

    for u in customers:
        _settle_ledger(db, u, target=65000 if u is demo else None)  # the walkthrough starts at ₹650

    # ---- Around the sessions: favourites, family, tickets, payouts ----
    db.add(Favorite(user_id=demo.id, astrologer_id=astros[0].id, created_at=now - timedelta(days=12)))
    db.add(Favorite(user_id=demo.id, astrologer_id=astros[6].id, created_at=now - timedelta(days=4)))
    db.add(FamilyProfile(user_id=demo.id, name="Sunita (Mummy)", relation="Mother", gender="female", birth_date="1968-02-11",
                         birth_time="04:30", birth_place="Nashik, India", created_at=now - timedelta(days=10)))
    db.add(FamilyProfile(user_id=demo.id, name="Rohan", relation="Brother", gender="male", birth_date="1999-12-03",
                         birth_time=None, birth_place="Mumbai, India", created_at=now - timedelta(days=10)))
    refunded = db.query(Consultation).filter_by(customer_id=demo.id, refunded=True).first()
    for k, (subject, message, status, refund, reply) in enumerate(TICKETS):
        who = customers[2 + k] if k < 2 else demo
        db.add(Ticket(user_id=who.id, consultation_id=refunded.id if who is demo else None, subject=subject, message=message,
                      status=status, refund_requested=refund, admin_reply=reply,
                      created_at=now - timedelta(days=5 if status == "resolved" else k, hours=3 + k)))
    for a, amount, status, days in ((astros[3], 1200000, "paid", 9), (astros[0], 800000, "paid", 6),
                                    (astros[1], 650000, "requested", 1), (astros[8], 900000, "requested", 0)):
        # Paid payouts take part of what was earned, requests only what is still available — so every
        # expert keeps a visible "available to withdraw" balance.
        available = a.earnings_paise - a.paid_out_paise
        amount = min(amount, available * 6 // 10 // 100 * 100)
        p = Payout(astrologer_id=a.id, amount_paise=amount, status=status,
                   note="Monthly payout" if status == "paid" else "", created_at=now - timedelta(days=days, hours=2),
                   processed_at=now - timedelta(days=days) if status == "paid" else None)
        db.add(p)
        if status == "paid":
            a.paid_out_paise += p.amount_paise
    admin = db.query(User).filter_by(role="admin").first()
    for action, days, detail in (("astrologer.status", 20, {"astrologer_id": astros[9].id, "status": "approved"}),
                                 ("settings.update", 13, {"commission_percent": 40}),
                                 ("payout.paid", 9, {"payout_id": 1}),
                                 ("payout.paid", 6, {"payout_id": 2}),
                                 ("ticket.reply", 4, {"ticket_id": 3})):
        db.add(AuditLog(actor_id=admin.id if admin else None, action=action, detail=detail, created_at=now - timedelta(days=days, hours=1)))


def backfill_activity(db: Session) -> int:
    """Write the activity-log events the existing records imply, once.

    Older databases (and the back-dated demo history) have sessions, recharges and accounts but no log
    lines for them. This replays them as events — sign-ins, requests, accepts, endings, recharges, reviews,
    online/offline — so the admin's Activity log tells the whole story. Returns how many rows were added;
    a database that already has session events is left alone.
    """
    if db.query(AuditLog).filter(AuditLog.action == "consultation.requested").first():
        return 0
    rng = random.Random(42)
    now = utcnow()
    rows: list[AuditLog] = []

    def add(actor_id, action, when, **detail):
        rows.append(AuditLog(actor_id=actor_id, action=action, detail=detail, created_at=when))

    users = {u.id: u for u in db.query(User).all()}
    astros = {a.id: a for a in db.query(Astrologer).all()}
    for u in users.values():
        if u.role == "admin":
            continue
        contact = u.phone or u.email or ""
        masked = (f"{contact[:1]}***@{contact.partition('@')[2]}" if "@" in contact else f"{contact[:3]} ****{contact[-4:]}") if contact else "****"
        method = "google" if u.email and not u.phone else "otp"
        add(None, "auth.otp_sent", u.created_at - timedelta(seconds=35), contact=masked, channel="email" if "@" in contact else "sms",
            purpose="register", existing=False, ip="203.0.113.10")
        add(u.id, "account.created", u.created_at, user_id=u.id, role=u.role, method=method, ip="203.0.113.10", name=u.name)
        add(u.id, "auth.login", u.created_at, user_id=u.id, role=u.role, ip="203.0.113.10", method=method, new=True)

    for c in db.query(Consultation).order_by(Consultation.id).all():
        a = astros.get(c.astrologer_id)
        cust = users.get(c.customer_id)
        if not a or not cust:
            continue
        at = c.requested_at or c.created_at
        base = dict(consultation_id=c.id, kind=c.kind, customer_id=c.customer_id, astrologer_id=a.id)
        add(cust.id, "auth.login", at - timedelta(minutes=rng.randint(2, 15)), user_id=cust.id, role="customer",
            ip=f"49.37.{rng.randint(1, 254)}.{rng.randint(1, 254)}", method="otp", new=False)
        add(cust.id, "consultation.requested", at, **base, astrologer_user_id=a.user_id, rate_paise=c.rate_paise, free_minutes=c.free_minutes or 0)
        if c.status == "missed":
            add(None, "consultation.missed", at + timedelta(seconds=60), **base, waited_seconds=60)
        elif c.status == "rejected":
            add(a.user_id, "consultation.rejected", c.ended_at or at + timedelta(seconds=20), **base)
        elif c.status == "cancelled":
            add(cust.id, "consultation.cancelled", c.ended_at or at + timedelta(seconds=30), **base, reason=c.end_reason or "customer cancelled")
        else:
            started = c.started_at or at + timedelta(seconds=40)
            add(a.user_id, "consultation.accepted", started, **base, connecting=c.kind == "call", waited_seconds=int((started - at).total_seconds()))
            if c.kind == "call":
                add(None, "consultation.started", started + timedelta(seconds=rng.randint(4, 12)), **base, connect_seconds=rng.randint(4, 12))
            if c.status == "ended":
                add(cust.id if (c.end_reason or "").startswith("customer") else a.user_id, "consultation.ended", c.ended_at or started, **base,
                    reason=c.end_reason or "ended by customer", seconds=c.billed_seconds or 0, minutes=c.billed_minutes or 0,
                    amount_paise=c.amount_paise or 0, free_minutes=0, no_reply=False)
    for r in db.query(Review).all():
        add(r.customer_id, "consultation.review", r.created_at, consultation_id=r.consultation_id, customer_id=r.customer_id,
            astrologer_id=r.astrologer_id, rating=r.rating)
    for t in db.query(WalletTxn).filter(WalletTxn.kind == "recharge").all():
        order = f"order_{t.id:08x}"
        add(t.user_id, "auth.login", t.created_at - timedelta(minutes=rng.randint(1, 6)), user_id=t.user_id, role="customer",
            ip=f"49.37.{rng.randint(1, 254)}.{rng.randint(1, 254)}", method="otp", new=False)
        add(t.user_id, "wallet.recharge_started", t.created_at - timedelta(seconds=rng.randint(40, 120)), user_id=t.user_id,
            amount_paise=t.amount_paise, payable_paise=int(round(t.amount_paise * 1.18)), order_id=order)
        add(t.user_id, "wallet.recharged", t.created_at, user_id=t.user_id, amount_paise=t.amount_paise,
            payable_paise=int(round(t.amount_paise * 1.18)), order_id=order, payment_id=f"pay_{t.id:08x}")
    for p in db.query(Payout).all():
        a = astros.get(p.astrologer_id)
        if a:
            add(a.user_id, "payout.requested", p.created_at, user_id=a.user_id, astrologer_id=a.id, amount_paise=p.amount_paise)
    for t in db.query(Ticket).all():
        add(t.user_id, "ticket.created", t.created_at, user_id=t.user_id, ticket_id=t.id, consultation_id=t.consultation_id,
            refund_requested=t.refund_requested, subject=t.subject[:80])
    # Experts come online most mornings (IST) and go offline in the evening; the ones online now are still on.
    ist = timedelta(hours=5, minutes=30)
    today = (now + ist).date()
    for a in astros.values():
        if a.status != "approved":
            continue
        for back in range(14, -1, -1):
            day = today - timedelta(days=back)
            if back and rng.random() < 0.25:
                continue
            on = datetime.combine(day, datetime.min.time()) + timedelta(hours=rng.randint(8, 11), minutes=rng.randint(0, 59)) - ist
            off = on + timedelta(hours=rng.randint(5, 10), minutes=rng.randint(0, 59))
            if on > now:
                continue
            add(a.user_id, "auth.login", on - timedelta(seconds=rng.randint(20, 90)), user_id=a.user_id, role="astrologer", ip="106.51.0.0", method="otp", new=False)
            add(a.user_id, "astrologer.online", on, user_id=a.user_id, astrologer_id=a.id, online=True)
            if off < now and not (back == 0 and a.is_online):
                add(a.user_id, "astrologer.online", off, user_id=a.user_id, astrologer_id=a.id, online=False)
    admin = db.query(User).filter_by(role="admin").first()
    if admin:
        for back in range(14, -1, -1):
            at = datetime.combine(today - timedelta(days=back), datetime.min.time()) + timedelta(hours=10, minutes=rng.randint(0, 50)) - ist
            if at < now:
                add(admin.id, "admin.login", at, user_id=admin.id, role="admin", ip="103.21.58.4", new_network=False)
    db.add_all(rows)
    db.flush()
    return len(rows)


def seed(db: Session) -> None:
    email = settings.admin_email.strip().lower()
    if not db.query(User).filter_by(email=email).first():
        db.add(User(role="admin", email=email, name="Administrator", password_hash=hash_password(settings.admin_password)))
        db.flush()

    if not settings.is_production and not db.query(Astrologer).first():
        seed_demo(db)
        backfill_activity(db)
    db.commit()
