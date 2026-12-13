# AstroPower24 — consultation platform (Phase 1 MVP)

An astrologer-consultation marketplace (customers pay per minute to chat or call verified astrologers), built from the *AstroPower24 Premium UI Workflow* blueprint.

| Part | Stack | Folder |
| --- | --- | --- |
| Customer app, astrologer app, admin portal | Expo SDK 58 (React Native) — one codebase for Android, iOS and web, role-based | `app/` |
| API, billing, chat gateway | FastAPI + SQLAlchemy (SQLite in dev, PostgreSQL in prod), WebSockets | `backend/` |

## Run it locally

```bash
cd backend && python3.13 -m venv venv && venv/bin/pip install -r requirements.txt
venv/bin/python -m uvicorn app.main:app --port 8010
```

```bash
cd app && npm install && npx expo start --web
```

Press `a`/`i` in the Expo terminal for Android/iOS. On a real phone set `EXPO_PUBLIC_API_URL=http://<your-mac-ip>:8010/api`.

Development seed data: six approved astrologers (phones `+919000000001`–`06`), a demo customer `9999999999` with Rs 650, and the admin from `ADMIN_EMAIL`/`ADMIN_PASSWORD` (defaults in `backend/app/config.py`). OTP codes are shown on screen in development.

Tests: `cd backend && venv/bin/python -m pytest` — covers OTP login, recharge (incl. replay), chat billing, wallet cut-off, missed requests, refunds, astrologer onboarding and admin access control.

## What's built (Phase 1)

**Customer** — OTP login (mobile or email), birth details, home with recommended/online experts, search & filter by specialty/language/price/rating, expert profile with reviews, wallet with recharge packs + GST + transaction history, paid chat (live WebSocket, typing indicator, server-side timer), voice-call screen, end-of-session bill and rating, history, support tickets.

**Astrologer** — OTP registration → profile, specialties, languages, rates, ID + document upload, bank details → admin approval → online toggle, real-time incoming requests (accept/decline, 60 s auto-miss), customer birth details during the session, sessions, earnings and payout requests.

**Admin** — overview stats (live sessions, revenue, commission, recharges), approve/reject/suspend experts and view KYC documents, edit rates, live and past sessions with force-end and refunds, customer search/block/wallet adjustment, commission/GST/min-balance/timeout/recharge-pack settings, payout processing, support tickets, audit log API.

**Billing rules** (`backend/app/services.py`) — all money in paise; wallet ledger with idempotent references; customer must hold `min_balance_minutes` × rate to start; billed per started minute; the server ends a session automatically when the wallet can't cover the next minute; commission is snapshotted per session; refunds reverse the astrologer share.

## Not done yet — needs your input

- **Cisco voice**: `backend/app/telephony.py` has a `CiscoTelephony` stub. The call flow, billing and forced hang-up are wired to a mock provider until the exact Cisco product, number masking and carrier are confirmed.
- **SMS OTP**: email OTP works via SMTP; plug an SMS gateway (MSG91/Twilio, DLT-approved sender) into `send_otp` in `backend/app/routers/auth.py`.
- **Razorpay**: set live keys in `backend/.env`. Web uses Checkout.js; mobile opens the hosted `/api/pay/{order}` page; the webhook at `/api/payments/razorpay/webhook` is the backup credit path.
- **Push notifications** for astrologers when the app is backgrounded (expo-notifications) — today requests arrive over WebSocket while the app is open.
- **Phase 2**: video calls, scheduling, waiting queue, Kundli, horoscopes, promotions, multilingual.
- Sample astrologer photos come from pravatar.cc placeholders — replace with real expert photos.

## Production checklist

`APP_ENV=production` refuses to start with the default `JWT_SECRET` or admin password, hides OTP codes and disables mock payments. Use PostgreSQL, run one API worker (the WebSocket hub is in-process — move to Redis pub/sub before scaling out), put nginx with TLS in front, and build the apps with EAS (`npx eas-cli@latest build`).
# astropower24
