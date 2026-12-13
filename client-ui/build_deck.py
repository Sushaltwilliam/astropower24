"""Build deck.html: a 16:9 slide deck of every AstroPower24 screen, rendered to PDF by render_deck.mjs."""
import html
import json
from pathlib import Path

ROOT = Path(__file__).parent
DATE = "27 October 2026"

APPS = [
    ("onboarding", "Everyone", "Sign-in and onboarding",
     "One entrance for customers and astrologers, with a one-time code instead of passwords. The operations team has its own sign-in.",
     [("01-sign-in", "Sign in", "Customers and astrologers sign in with a mobile number or email.", "/login"),
      ("02-register-customer", "Register as a customer", "Name and mobile number. Birth details are asked next.", "/login"),
      ("03-register-astrologer", "Register as an astrologer", "Every field is required: name, mobile, experience, specialities, languages and a short bio. Then KYC and admin approval.", "/login"),
      ("04-otp", "One-time code", "A six-digit code sent by SMS or email.", "/login"),
      ("05-admin-sign-in", "Admin sign-in", "Email and password login for the operations team.", "/admin-login")]),
    ("customer", "For seekers", "Customer app",
     "Find a verified astrologer, chat or call, and pay only for the minutes used from a prepaid wallet.",
     [("10-home", "Home", "Wallet balance, a shortcut back to a live session, quick actions, experts online now and top rated.", "/"),
      ("11-experts", "Find an expert", "Search, filter by speciality or online status, and sort by popularity, rating, price or experience.", "/astrologers"),
      ("12-expert-profile", "Expert profile", "Rating, experience, minutes served, languages, reviews and per-minute rates for call and chat.", "/astrologer/2"),
      ("13-live-chat", "Live chat", "Real-time chat with a running timer, the rate and the balance left. End at any time.", "/consult/9"),
      ("14-voice-call", "Voice call", "Private, number-masked call with mute, speaker and keypad.", "/consult/11"),
      ("15-session-summary", "Session summary", "Minutes billed, amount charged, the full chat, a star rating and a way to report an issue.", "/consult/1"),
      ("16-wallet", "Wallet", "Recharge packs with GST shown up front. Pays by UPI, card or netbanking through Razorpay.", "/wallet"),
      ("17-chats", "Chats and calls", "Every live and past consultation with its length and cost.", "/history"),
      ("18-me", "Account", "Birth details, wallet, history, help, privacy and sign out.", "/profile"),
      ("19-birth-details", "Birth details", "Date, time and place of birth that the astrologer reads the chart from.", "/birth-details"),
      ("20-support", "Help and support", "Raise a ticket and see the team’s replies.", "/support"),
      ("21-kundli", "Your Kundli", "Vedic sun sign, element and ruling planet from the birth details, with Vedic astrologers for a full reading.", "/kundli"),
      ("22-legal", "Privacy and terms", "What is collected, who can see it, and the terms for customers and astrologers.", "/legal")]),
    ("astrologer", "For experts", "Astrologer app",
     "Go online, accept consultations, see earnings as they happen and withdraw to a bank account.",
     [("30-astro-today", "Today", "Online switch, earnings at a glance and the live session.", "/astro"),
      ("31-astro-request", "Incoming request", "Who is asking, chat or call, the rate and their birth details. Accept or decline.", "/astro"),
      ("32-astro-chat", "Chat with a customer", "The customer’s birth details stay pinned above the conversation.", "/consult/9"),
      ("33-astro-sessions", "Sessions", "Every consultation with its status, minutes and earnings.", "/astro/history"),
      ("34-astro-earnings", "Earnings and payouts", "Available balance, payout history and a withdrawal request (minimum Rs 100).", "/astro/earnings"),
      ("35-astro-profile", "Profile", "One menu for the public profile, rates, ID verification, bank account, help and terms.", "/astro/profile"),
      ("37-astro-public", "Public profile", "Name, photo, experience, specialities, languages and bio, with every required field checked.", "/astro-edit/public"),
      ("38-astro-rates", "Consultation rates", "Per-minute chat and call rates, with an example of what a customer pays.", "/astro-edit/rates"),
      ("39-astro-kyc", "Identity verification", "ID type, ID number and a photo or PDF of the ID, kept private for the verification team.", "/astro-edit/kyc"),
      ("40-astro-bank", "Bank account", "Account number entered twice and IFSC checked before payouts.", "/astro-edit/bank"),
      ("36-astro-pending", "Awaiting approval", "What a newly registered astrologer completes before going live.", "/astro")]),
    ("admin", "For the operations team", "Master admin",
     "Run the marketplace: approve experts, watch live sessions, set commission and pricing, pay astrologers and answer tickets.",
     [("50-admin-overview", "Operations overview", "Live sessions, experts online, pending approvals, sales, commission, recharges and what needs attention.", "/admin"),
      ("51-admin-experts", "Experts and approvals", "Approve or reject new astrologers, view their ID and bank details, and set per-minute rates.", "/admin/astrologers"),
      ("52-admin-sessions", "Sessions", "Watch live sessions, read chats, force-end a session and refund ended ones.", "/admin/sessions"),
      ("53-admin-users", "Users", "Search customers by name, phone or email and see wallet balances.", "/admin/users"),
      ("54-admin-finance", "Finance", "Sales, commission and recharges for the week, payouts due, and payout approvals and history.", "/admin/finance"),
      ("55-admin-support", "Support tickets", "Reply to and resolve tickets from customers and astrologers.", "/admin/support"),
      ("56-admin-settings", "Settings", "Commission, GST, wallet packs, welcome bonus, consultation rules, astrologer sign-ups, support contacts and admin password.", "/admin/settings"),
      ("57-admin-user", "Customer details", "Birth details, wallet balance and adjustments, consultations, transactions and account blocking.", "/admin-user/8"),
      ("58-admin-expert", "Expert details", "Status actions, ID and bank details, rates, earnings, consultations and payouts.", "/admin-expert/1"),
      ("59-admin-activity", "Activity log", "Every approval, refund, wallet adjustment, payout and settings change, with who did it.", "/admin-activity")]),
]
TOTAL = sum(len(a[4]) for a in APPS)
e = html.escape


BANDS = json.loads((ROOT / "bands.json").read_text())

# iOS status bar glyphs (drawn in currentColor so they flip on dark screens)
STATUS_ICONS = (
    '<svg viewBox="0 0 18 12" class="sig"><rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5" y="5.5" width="3" height="6.5" rx="1"/>'
    '<rect x="10" y="3" width="3" height="9" rx="1"/><rect x="15" y="0" width="3" height="12" rx="1"/></svg>'
    '<svg viewBox="0 0 16 12" class="wifi"><path d="M8 11.6 5.6 9.1a3.4 3.4 0 0 1 4.8 0z"/><path d="M8 5.9a6.3 6.3 0 0 1 4.5 1.9l-1.4 1.4a4.3 4.3 0 0 0-6.2 0L3.5 7.8A6.3 6.3 0 0 1 8 5.9z"/>'
    '<path d="M8 1.4c3.1 0 5.9 1.2 8 3.3l-1.4 1.4A9.3 9.3 0 0 0 8 3.4a9.3 9.3 0 0 0-6.6 2.7L0 4.7A11.3 11.3 0 0 1 8 1.4z"/></svg>'
    '<svg viewBox="0 0 28 13" class="bat"><rect x=".5" y=".5" width="24" height="12" rx="3.8" fill="none" stroke="currentColor" opacity=".4"/>'
    '<rect x="2.5" y="2.5" width="18" height="8" rx="2"/><path d="M26 4.5v4c.9-.3 1.5-1.1 1.5-2s-.6-1.7-1.5-2z" opacity=".45"/></svg>'
)


def luminance(hex_color):
    r, g, b = (int(hex_color[i:i + 2], 16) / 255 for i in (1, 3, 5))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def phone(file, cls="phone"):
    """An iPhone 18 Pro Max: titanium frame, side buttons, Dynamic Island, status bar and home indicator."""
    band = BANDS[file]
    top = ", ".join(band["top"])
    bottom = ", ".join(band["bottom"])
    ink = "light" if luminance(band["top"][2]) < 0.45 else "dark"
    home = "light" if luminance(band["bottom"][2]) < 0.45 else "dark"
    return (f'<div class="iphone {cls}"><i class="btn action"></i><i class="btn vol-up"></i><i class="btn vol-down"></i>'
            f'<i class="btn power"></i><i class="btn camctl"></i><div class="bezel"><div class="display">'
            f'<div class="status {ink}" style="background:linear-gradient(90deg,{top})"><b>9:41</b><span class="island"></span>'
            f'<span class="icons">{STATUS_ICONS}</span></div>'
            f'<img src="screens/mobile/{file}.jpg" alt="">'
            f'<div class="home {home}" style="background:linear-gradient(90deg,{bottom})"><span></span></div>'
            f'<div class="glare"></div></div></div></div>')


def browser(file, path):
    return (f'<div class="browser"><div class="chrome"><i></i><i></i><i></i>'
            f'<span>astropower24.com{e(path)}</span></div><img src="screens/web/{file}.jpg" alt=""></div>')


pages = []
page_no = 0


def page(body, cls="", footer=True):
    global page_no
    page_no += 1
    foot = (f'<footer><span><img src="emblem.png" alt="">AstroPower24 · App UI review</span>'
            f'<span>{page_no:02d}</span></footer>') if footer else ""
    pages.append(f'<section class="page {cls}">{body}{foot}</section>')


# Cover
page(f"""
  <div class="cover-text">
    <div class="cover-logo"><img src="logo.png" alt="AstroPower24"></div>
    <div class="eyebrow light">Client review · UI version 1.0</div>
    <h1>App design for customers, astrologers and the master admin</h1>
    <p>All {TOTAL} screens, each shown on iPhone 18 Pro Max and on a desktop browser. One app runs on iPhone, Android and the web.</p>
    <div class="meta">{DATE}</div>
  </div>
  <div class="fan">
    {phone('13-live-chat', 'phone f1')}{phone('10-home', 'phone f2')}{phone('30-astro-today', 'phone f3')}
  </div>""", "cover", footer=False)

# What's inside
cards = []
for aid, eyebrow, title, intro, screens in APPS:
    items = "".join(f"<li>{e(s[1])}</li>" for s in screens)
    cards.append(f'<div class="inside-card"><div class="eyebrow">{e(eyebrow)}</div><h3>{e(title)}</h3>'
                 f'<div class="count">{len(screens)} screens</div><ul>{items}</ul></div>')
page(f"""
  <div class="head"><div class="eyebrow">Overview</div><h2>What’s inside</h2>
  <p>The same design adapts to the screen: a floating tab bar on phones, a sidebar and wider multi-column pages on a computer.</p></div>
  <div class="inside">{''.join(cards)}</div>
  <div class="platforms"><span>Android</span><span>iPhone</span><span>Web on any computer</span><span>Razorpay payments</span><span>Live chat and voice calls</span></div>
""", "inside-page")

n = 0
for aid, eyebrow, title, intro, screens in APPS:
    first = n + 1
    rows = "".join(f'<li><b>{first + i:02d}</b>{e(s[1])}</li>' for i, s in enumerate(screens))
    page(f"""
      <div class="divider-panel">
        <div class="eyebrow light">{e(eyebrow)}</div>
        <h2>{e(title)}</h2>
        <p>{e(intro)}</p>
        <div class="range">Screens {first:02d}–{first + len(screens) - 1:02d}</div>
      </div>
      <div class="divider-list"><ol>{rows}</ol></div>
      <div class="divider-shots">{phone(screens[0][0])}{browser(screens[min(1, len(screens) - 1)][0], screens[min(1, len(screens) - 1)][3])}</div>
    """, "divider")
    for file, name, desc, path in screens:
        n += 1
        page(f"""
          <div class="shot-head">
            <div class="num">{n:02d}</div>
            <div><div class="eyebrow">{e(title)}</div><h2>{e(name)}</h2></div>
            <p>{e(desc)}</p>
          </div>
          <div class="shot-row">
            <figure>{phone(file)}<figcaption>iPhone 18 Pro Max</figcaption></figure>
            <figure>{browser(file, path)}<figcaption>Desktop web \u00b7 1280 \u00d7 800</figcaption></figure>
          </div>
        """, "screen")

# Closing page
page(f"""
  <div class="close">
    <img src="logo.png" alt="AstroPower24">
    <h2>Thank you</h2>
    <p>Share your comments by screen number, for example “07 Find an expert: show price first”.<br>
    We’ll update the design and send a new version for review.</p>
  </div>""", "closing", footer=False)

CSS = """
@page { size: 1600px 900px; margin: 0; }
:root { --ivory: #F7F1E8; --ink: #221A1E; --muted: #6E6266; --maroon: #920A11; --gold: #A9771F; --gold-l: #F0CD7E;
  --royal: #3A1670; --line: rgba(80,40,50,.14); --display: "Marcellus", Georgia, serif; --body: "Figtree", -apple-system, "Segoe UI", sans-serif; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { background: var(--ivory); }
body { font-family: var(--body); color: var(--ink); -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.page { width: 1600px; height: 900px; position: relative; overflow: hidden; break-after: page;
  background: radial-gradient(900px 600px at -5% -10%, rgba(242,184,75,.30), transparent 60%),
              radial-gradient(800px 700px at 105% 30%, rgba(224,119,154,.20), transparent 60%),
              radial-gradient(900px 600px at 30% 120%, rgba(140,107,232,.18), transparent 60%), var(--ivory); }
.eyebrow { font-size: 15px; font-weight: 700; letter-spacing: .16em; text-transform: uppercase; color: var(--gold); }
.eyebrow.light { color: var(--gold-l); }
h1, h2, h3 { font-family: var(--display); font-weight: 400; text-wrap: balance; }
footer { position: absolute; left: 70px; right: 70px; bottom: 26px; display: flex; justify-content: space-between; align-items: center;
  font-size: 14px; color: var(--muted); font-variant-numeric: tabular-nums; }
footer span { display: flex; align-items: center; gap: 10px; }
footer img { width: 22px; height: 22px; }

/* iPhone 18 Pro Max. Sizes are in em: set font-size to (device width / 100). Screen = 440 x 956 pt. */
.iphone { position: relative; width: 100em; padding: 1.15em; border-radius: 17.4em;
  background: linear-gradient(135deg, #e9e5df 0%, #a6a19a 18%, #f4f1ec 34%, #8d8881 52%, #d8d3cc 70%, #77726c 86%, #cfcac3 100%);
  box-shadow: 0 0 0 .25em rgba(60,50,45,.35), 0 4.5em 9em -2.5em rgba(40,10,25,.55), 0 1.5em 3em -1em rgba(40,10,25,.25); }
.iphone .bezel { background: #050505; border-radius: 16.3em; padding: 1.65em; }
.iphone .display { position: relative; border-radius: 14.6em; overflow: hidden; background: #000; display: flex; flex-direction: column; }
.iphone .display img { display: block; width: 100%; height: auto; }
.iphone .status { height: 11.47em; flex: none; display: flex; align-items: center; justify-content: space-between; padding: 1.2em 7.2em 0 9.6em; position: relative;
  font-family: -apple-system, "SF Pro Text", "Helvetica Neue", sans-serif; }
.iphone .status.dark { color: #000; } .iphone .status.light { color: #fff; }
.iphone .status b { font-size: 3.65em; font-weight: 600; letter-spacing: -.01em; }
.iphone .status .icons { display: flex; align-items: center; gap: 1.25em; }
.iphone .status svg { fill: currentColor; height: 2.6em; width: auto; }
.iphone .status svg.bat { height: 2.8em; }
.iphone .island { position: absolute; left: 50%; top: 2.35em; transform: translateX(-50%); width: 26.8em; height: 7.85em; border-radius: 4em; background: #000;
  box-shadow: inset 0 0 0 .2em #111; }
.iphone .island::after { content: ""; position: absolute; right: 2.2em; top: 50%; width: 2.4em; height: 2.4em; transform: translateY(-50%); border-radius: 50%;
  background: radial-gradient(circle at 35% 35%, #2b3a55, #0b0f18 60%); }
.iphone .home { height: 7.22em; flex: none; display: flex; align-items: flex-end; justify-content: center; padding-bottom: 1.7em; }
.iphone .home span { width: 28.7em; height: 1.1em; border-radius: 1em; background: rgba(0,0,0,.82); }
.iphone .home.light span { background: rgba(255,255,255,.9); }
.iphone .glare { position: absolute; inset: 0; pointer-events: none; border-radius: inherit;
  background: linear-gradient(115deg, rgba(255,255,255,.16) 0%, rgba(255,255,255,0) 28%); }
.iphone .btn { position: absolute; width: .9em; border-radius: .5em; background: linear-gradient(90deg, #8d8881, #e4e0da 45%, #8d8881); }
.iphone .action { left: -.75em; top: 24em; height: 6.5em; }
.iphone .vol-up { left: -.75em; top: 35em; height: 12em; }
.iphone .vol-down { left: -.75em; top: 50em; height: 12em; }
.iphone .power { right: -.75em; top: 38em; height: 19em; }
.iphone .camctl { right: -.55em; top: 79em; height: 9em; width: .7em; background: linear-gradient(90deg, #6c6862, #bdb8b1); }
.browser { background: #fff; border-radius: 16px; overflow: hidden; border: 1px solid rgba(60,30,40,.12);
  box-shadow: 0 45px 90px -30px rgba(40,10,25,.5), 0 15px 30px -12px rgba(40,10,25,.2); }
.browser .chrome { height: 38px; display: flex; align-items: center; gap: 8px; padding: 0 16px; background: #F4EFEA; border-bottom: 1px solid var(--line); }
.browser .chrome i { width: 11px; height: 11px; border-radius: 50%; background: #E2D6CF; }
.browser .chrome i:nth-child(1) { background: #EE6A5F; } .browser .chrome i:nth-child(2) { background: #F5BD4F; } .browser .chrome i:nth-child(3) { background: #61C454; }
.browser .chrome span { margin-left: 14px; flex: 1; max-width: 460px; background: #fff; border-radius: 8px; padding: 4px 12px; font-size: 13px; color: var(--muted); }
.browser img { display: block; width: 100%; height: auto; }

/* Cover */
.cover { background: linear-gradient(135deg, #22093F 0%, #3A1670 45%, #6E2A80 100%); color: #fff; }
.cover::after { content: ""; position: absolute; inset: auto -200px -300px auto; width: 900px; height: 900px; border-radius: 50%;
  background: radial-gradient(circle, rgba(240,205,126,.28), transparent 65%); }
.cover-text { position: absolute; left: 90px; top: 90px; width: 720px; display: grid; gap: 26px; z-index: 1; }
.cover-logo { background: var(--ivory); border-radius: 26px; padding: 18px 26px; width: 360px; }
.cover-logo img { width: 100%; display: block; }
.cover h1 { font-size: 64px; line-height: 1.06; color: #fff; }
.cover p { font-size: 22px; line-height: 1.5; color: rgba(255,255,255,.82); max-width: 620px; }
.cover .meta { font-size: 17px; color: var(--gold-l); font-weight: 600; letter-spacing: .04em; }
.fan { position: absolute; right: 70px; top: 120px; width: 700px; height: 760px; z-index: 1; }
.fan .iphone { position: absolute; font-size: 3px; }
.fan .f1 { left: 0; top: 90px; transform: rotate(-8deg); }
.fan .f2 { left: 200px; top: 0; z-index: 2; }
.fan .f3 { left: 400px; top: 90px; transform: rotate(8deg); }

/* Overview */
.head { position: absolute; left: 70px; top: 64px; width: 1100px; display: grid; gap: 10px; }
.head h2 { font-size: 52px; }
.head p { font-size: 20px; color: var(--muted); line-height: 1.5; }
.inside { position: absolute; left: 70px; right: 70px; top: 260px; display: grid; grid-template-columns: repeat(4, 1fr); gap: 22px; }
.inside-card { background: rgba(255,255,255,.78); border: 1px solid rgba(255,255,255,.9); border-radius: 22px; padding: 26px; display: grid; gap: 8px; align-content: start;
  box-shadow: 0 20px 40px -26px rgba(60,20,30,.35); }
.inside-card h3 { font-size: 30px; }
.inside-card .count { font-size: 15px; font-weight: 700; color: var(--maroon); }
.inside-card ul { list-style: none; display: grid; gap: 7px; margin-top: 10px; font-size: 16px; }
.inside-card li { padding-left: 16px; position: relative; }
.inside-card li::before { content: ""; position: absolute; left: 0; top: 9px; width: 6px; height: 6px; border-radius: 50%; background: var(--gold); }
.platforms { position: absolute; left: 70px; bottom: 76px; display: flex; gap: 12px; }
.platforms span { background: var(--royal); color: #fff; border-radius: 999px; padding: 9px 18px; font-size: 15px; font-weight: 600; }

/* Section divider */
.divider-panel { position: absolute; left: 0; top: 0; bottom: 0; width: 600px; padding: 100px 70px; display: grid; align-content: center; gap: 22px;
  background: linear-gradient(160deg, #2A0F55, #4A1D7A 60%, #7A2C86); color: #fff; }
.divider-panel h2 { font-size: 68px; line-height: 1.05; }
.divider-panel p { font-size: 21px; line-height: 1.55; color: rgba(255,255,255,.84); }
.divider-panel .range { font-size: 16px; font-weight: 600; color: var(--gold-l); letter-spacing: .05em; }
.divider-list { position: absolute; left: 660px; top: 110px; width: 380px; }
.divider-list ol { list-style: none; display: grid; gap: 4px; }
.divider-list li { display: flex; gap: 18px; align-items: baseline; font-size: 21px; padding: 10px 0; border-bottom: 1px solid var(--line); }
.divider-list b { font-family: var(--body); font-weight: 600; color: var(--gold); font-size: 22px; width: 32px; font-variant-numeric: tabular-nums; }
.divider-shots { position: absolute; left: 1090px; top: 120px; width: 460px; height: 700px; }
.divider-shots .iphone { position: absolute; font-size: 2.9px; right: 0; top: -20px; z-index: 2; }
.divider-shots .browser { position: absolute; width: 520px; left: -60px; top: 330px; }

/* Screen page */
.shot-head { z-index: 1; position: absolute; left: 70px; right: 70px; top: 46px; display: grid; grid-template-columns: auto 520px 1fr; gap: 26px; align-items: center; }
.shot-head .num { font-family: var(--body); font-weight: 300; letter-spacing: -0.04em; font-size: 72px; color: var(--gold); line-height: 1; font-variant-numeric: tabular-nums; }
.shot-head h2 { font-size: 44px; line-height: 1.1; margin-top: 4px; }
.shot-head p { font-size: 19px; line-height: 1.5; color: var(--muted); border-left: 2px solid var(--gold-l); padding-left: 24px; max-width: 560px; }
.shot-row { z-index: 1; position: absolute; left: 70px; right: 70px; top: 190px; bottom: 60px; display: flex; justify-content: center; align-items: flex-start; gap: 54px; }
.page.screen::before { content: ""; position: absolute; left: 50%; top: 56%; width: 1500px; height: 700px; transform: translate(-50%, -50%);
  background: radial-gradient(closest-side, rgba(255,255,255,.75), rgba(255,255,255,0)); }
.shot-head::after { content: ""; position: absolute; left: 0; right: 0; bottom: -22px; height: 1px; background: linear-gradient(90deg, var(--gold-l), rgba(240,205,126,0) 70%); }
.shot-row figure { display: grid; gap: 12px; justify-items: center; }
.shot-row figcaption { font-size: 12.5px; font-weight: 700; letter-spacing: .16em; text-transform: uppercase; color: var(--muted); margin-top: 6px; }
.shot-row .iphone { font-size: 2.82px; }
.shot-row .browser { width: 980px; }

/* Closing */
.closing { display: grid; place-items: center; }
.close { text-align: center; display: grid; gap: 26px; justify-items: center; }
.close img { width: 380px; }
.close h2 { font-size: 64px; }
.close p { font-size: 22px; line-height: 1.6; color: var(--muted); }
"""

(ROOT / "deck.html").write_text(f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>AstroPower24 App UI Review</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Marcellus&family=Figtree:wght@300;400;500;600;700&display=swap">
<style>{CSS}</style></head><body>
{''.join(pages)}
</body></html>
""")
print(f"{page_no} pages")
