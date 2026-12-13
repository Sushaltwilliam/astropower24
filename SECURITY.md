# AstroPower24 — security and safety

This file explains, plainly, what protects the people and the money on the platform, what each protection does and does not cover, and what must be done before launch. Read it with `DEPLOY.md` (putting the API on the VPS) and `backend/.env.example` (every setting). Every item below marked ✅ is built and covered by the automated tests in `backend/tests/test_flow.py`.

## 1. What the system holds and who can see it

| Data | Where | Who can see it | Protection |
| --- | --- | --- | --- |
| Customer name, mobile/email | `users` | The customer; admins | TLS in transit; erased on account deletion |
| Birth date, time and place | `users` | The customer; the astrologer **only while a consultation is open**; admins | Hidden from the astrologer once the session ends ✅ |
| Chat messages | `messages` | The two people in the consultation; admins (disputes) | Contact details auto-hidden ✅; blanked when the author deletes their account ✅ |
| Wallet ledger, Razorpay order ids | `wallet_txns`, `payment_orders` | The customer; admins | **Card/UPI details never touch our servers** (Razorpay) |
| Astrologer ID number and ID document | `astrologers` + `UPLOADS_DIR/kyc/*.enc` | The astrologer (until approved); admins | Document **encrypted at rest** (Fernet/AES) ✅, every admin view logged ✅ |
| Astrologer bank account, IFSC | `astrologers` | The astrologer; admins (payouts) | Format-validated; erased on deletion |
| Admin password | `users.password_hash` | Nobody | PBKDF2-SHA256, 310,000 rounds, per-user salt |
| Admin 2FA secret | `users.totp_secret` | Nobody | Encrypted with `DATA_ENCRYPTION_KEY` ✅ |
| Login codes | `otp_codes.code_hash` | Nobody | HMAC only; deleted after 24 hours ✅ |

## 2. Sign-in and sessions

- ✅ **Customers and astrologers** sign in with a 6-digit code. Codes expire in 10 minutes, allow 5 wrong tries, max 5 per contact and 30 per network address every 15 minutes; a new code cancels the old one.
- ✅ **Consent at sign-up.** A new account can't be created unless the person ticks *"I am 18 or older and agree to the Terms and Privacy Policy"*; the time is stored (`terms_accepted_at`). Customers can't save a birth date under 18 or in the future.
- ✅ **Admins** sign in with email + password (10+ characters, letters and numbers) **and, once turned on in Settings, a 6-digit code from an authenticator app** (TOTP, RFC 6238). A code can't be reused. Guessing is throttled (8 tries per account, 24 per address, 15 minutes) and every sign-in, success or failure, is logged with the address.
- ✅ **Sessions** are signed JWTs: 30 days for customers/astrologers, **12 hours for admins**. Each token is tied to a *token version*: changing the admin password, turning 2FA on, blocking a user, deleting an account, or tapping **Sign out of all devices** ends every existing session at once.
- On the phone the token is in the iOS Keychain / Android Keystore. On the web it is in `localStorage`, protected by the Content-Security-Policy in `DEPLOY.md`.
- ✅ Demo quick-login and on-screen codes exist **only when `APP_ENV=development`**; in production those endpoints return 404.
- ✅ **Operator recovery** (on the server only, logged): `python -m app.manage reset-2fa | reset-password <email>`.

## 3. User safety

- ✅ **Contact details are hidden in chat.** Phone numbers, emails, UPI IDs and links are replaced with `[hidden]` on the server before anyone sees them, and the chat shows a one-time notice: keep conversations and payments on AstroPower24. This stops astrologers moving customers to WhatsApp or asking for direct payment, and stops harassment outside the app.
- ✅ **Masked calls**: voice calls go through the telephony bridge, so neither side sees the other's number. With no real provider configured, production refuses call requests and the apps hide or disable Call.
- ✅ **Lock-screen privacy**: push notifications never include birth details or chat text.
- ✅ **Verified astrologers**: ID and bank details are required and an admin approves every profile before it goes live; admins can suspend instantly (the astrologer goes offline and disappears from the app).
- ✅ **Report and refund**: customers report a session from its summary; admins can refund it, and the refund is idempotent (can't be paid twice).
- ✅ **Flood protection**: 30 messages per minute per person in chat; typing indicators are rate-limited; WebSocket frames capped at 64 KB in production.
- ✅ **Adults only**, and the Terms say guidance is not medical, legal or financial advice.

## 4. Privacy rights (India's DPDP Act)

- ✅ **Delete my account** (Me → Delete my account, for customers and astrologers): erases name, phone, email, birth details, the astrologer's profile, ID document and bank details, and blanks every message the person wrote; ends all sessions. Wallet and consultation records are kept, anonymised, because tax law requires financial records to be retained. An astrologer must have been paid out first. The same number can register again later as a new account.
- ✅ **Data minimisation**: login codes are purged after 24 hours; only the latest ID document is kept.
- Data export on request is handled by support (no self-service button yet).

## 5. Money

- ✅ The server is the only clock: billing ends a session when the wallet can't cover the next minute.
- ✅ **Row locks** (PostgreSQL `SELECT … FOR UPDATE`) on wallets, payouts, refunds and session settlement, so two simultaneous requests can't double-spend, double-refund or double-pay.
- ✅ Every wallet change has an idempotency key, so a replayed Razorpay callback or webhook can't credit twice. Payments are verified by HMAC signature on the callback **and** the signed webhook. Mock recharges are refused in production.
- ✅ Payouts need an approved profile, bank details, the configured minimum and an admin decision; wallet adjustments are capped at Rs 50,000 per entry and need a reason. All of it is in the activity log with the admin's name.
- ✅ **Recharge limits and velocity** (Settings → Wallet): a smallest and largest single recharge, a daily cap per customer and a cap on payment attempts per hour, plus a per-address limit on order creation. A refused attempt is written to the activity log (`payment.limit_blocked`).
- ✅ **Webhook replay protection**: every delivery is stored by Razorpay's event id (`payment_events`); a retried or replayed copy is answered OK and changes nothing. A bad signature is logged (`payment.webhook_rejected`), rate-limited per address and emailed to the owner (at most hourly). Production refuses to start with Razorpay keys but no webhook secret.
- ✅ **Payment ↔ order binding**: a captured payment is credited only if its order id, amount, currency, capture status, refund state and the customer id in its notes all match our order.
- ✅ **Reconciliation every 30 minutes** (and on demand, Finance → Payment safety → Check now): orders that never got their callback or webhook are settled from Razorpay's own records, so a customer who paid is always credited and a failed attempt is marked failed. Credits made this way are logged as `payment.reconciled`.
- ✅ **Ledger integrity check**, same schedule: every wallet balance must equal its ledger, every ledger line must chain with no negative balance, and every recharge credit must match exactly one paid order (and the other way round). Problems are listed in the admin portal and emailed to the owner; nothing is corrected silently.
- ✅ **Bank details**: account numbers are encrypted at rest (`bank.py`, `manage.py encrypt-bank-details` for old rows) and masked everywhere in the admin portal; the full number is one audited click away (`bank.viewed`). A changed account pauses payouts for 48 hours, emails the expert and alerts the owner (`bank.changed`); one payout request at a time per expert.
- ✅ **No card data ever touches the server**: Razorpay Checkout handles the card, UPI or wallet step (PCI DSS Level 1, 3-D Secure / OTP as required by the RBI); we only receive an order id, a payment id and a signature.

## 5b. Watchdog, alarms and step-up (the layers added 4 Nov 2026)

- ✅ **Security watchdog every minute** (`backend/app/security_watch.py`): counts failed admin sign-ins, login-code floods, rejected payment webhooks, refused recharges, app crashes, server errors (5xx) and throttled requests (429) in a sliding window. Crossing a threshold opens an alarm in Settings → Security centre, emails the owner (at most hourly per kind) and pushes to admin phones; alarms resolve themselves after 15 quiet minutes or by hand.
- ✅ **Step-up re-authentication**: payouts, refunds, wallet adjustments, blocking, expert status changes, settings, ID documents and bank/ID number reveals require the admin's password (and authenticator code) again, valid for 10 minutes (`POST /admin/reauth`, `require_elevated`). Failed confirmations are logged and rate-limited.
- ✅ **Tamper-evident activity log**: every entry is sealed into a SHA-256 hash chain every 10 minutes (`prev_hash`, `hash`); the chain is verified on the same schedule and on demand. An entry edited or deleted directly in the database breaks the chain at that entry, which the Security centre shows and emails.
- ✅ **Posture checklist** with a score: production mode, two-step sign-in on every admin, default password changed, admin IP allowlist, encryption key, strong session secret, on-screen codes off, demo accounts off, pinned web origin, verified webhook, email alerts, SMS provider, intact audit chain.
- ✅ **Government ID numbers encrypted at rest** like bank numbers, masked in the admin portal, revealed only on request with a log entry (`kyc.number_viewed`); `manage.py encrypt-bank-details` converts existing rows.
- ✅ **Recent sign-ins** on every customer's and expert's profile (time, network, method), next to "Sign out of all devices".
- ✅ **Least-privilege service** on the server: the API runs under systemd with `ProtectSystem=strict`, `ProtectHome`, `PrivateDevices`, `NoNewPrivileges`, an empty capability set, a `@system-service` system-call filter and write access only to its data and uploads folders (`systemd-analyze security`: 1.3 OK, down from 8.5 EXPOSED). The unit is in DEPLOY.md.

## 6. Request and server protection

- ✅ Typed, bounded inputs on every endpoint (no raw dictionaries); photo URLs must be `https://`.
- ✅ Uploads: JPG/PNG/PDF only, checked by file signature, server-chosen name, `0600` permissions, encrypted, outside the web root, locked once approved.
- ✅ 256 KB body cap; CORS limited to your web origin; `nosniff`, `X-Frame-Options: DENY`, `no-referrer`, `Permissions-Policy`, `Cache-Control: no-store` on API data, HSTS in production; API docs off in production.
- ✅ SQL only through SQLAlchemy (no string-built SQL).
- ✅ The release apps refuse plain-http traffic when built with an `https://` API URL; Android disables backup of app data.
- ✅ **Production refuses to start** unless `JWT_SECRET` (32+ chars), `ADMIN_PASSWORD` (changed, 10+), `DATA_ENCRYPTION_KEY`, `OTP_DEBUG=false`, a real `CORS_ORIGINS` and PostgreSQL are set.

## 6b. Reverse engineering, hacking and phishing

**Against reverse engineering of the apps**
- ✅ **No secrets inside the app.** Scanned the shipped bundle: no API secrets, Razorpay secret, JWT key or passwords. Prices, wallet, billing and permissions are decided only on the server, so a modified app can't give itself money, minutes or admin rights.
- ✅ **Compiled and obfuscated code.** The app's JavaScript ships as Hermes bytecode (not readable source); Android release builds run **R8** to shrink and obfuscate the native code and strip unused resources.
- ✅ **Certificate pinning** (`app/plugins/with-cert-pinning.js`): production builds made with `API_PINS` refuse any server whose certificate isn't ours, so traffic can't be intercepted and studied through a proxy. Pins are verified at build (at least two, so a key change can't lock users out).
- ✅ **Screenshot and screen-recording blocking** on the login-code step, ID and bank screens, the admin's expert-detail screen and the 2FA key; on Android these screens are also blank in the recent-apps switcher.
- ✅ Android: app data excluded from backups; user-installed certificates are not trusted (Android default for apps targeting API 24+).

**Against hacking the server**
- ✅ Everything in §2–§6 (rate limits, typed inputs, row locks, encryption, security headers, production start-up guard).
- ✅ **Admin IP allowlist** (`ADMIN_ALLOWED_IPS`): the admin portal and every admin API can be limited to your office/home addresses.
- ✅ **Server lock-down script** `deploy/harden.sh`: firewall (only SSH/HTTP/HTTPS), SSH keys only and no root login, fail2ban for SSH and the login endpoints, automatic security updates.
- ✅ nginx rate limits on login endpoints and the whole API; nginx and uvicorn version headers hidden.

**Against phishing and fraud**
- ✅ Login code screen and every code message say: *never share this code; AstroPower24 will never ask for it*.
- ✅ **Stay safe card** in Help & support: what AstroPower24 will never ask for, official website and support contacts.
- ✅ Contact details, UPI IDs and links are hidden in chat (§3), so scammers can't move customers off the platform.
- ✅ **New-network sign-in alerts**: an admin sign-in from an address never seen before emails the admin immediately, and the activity log marks it.
- ✅ Admin two-step sign-in, 12-hour admin sessions, and "sign out of all devices".
- ✅ The hosted payment page has a strict Content-Security-Policy with per-request nonces and can't be framed by another site.
- ✅ Push notifications only open screens inside the app; links from outside are never followed.
- To do on the domain (DEPLOY.md §4c): **SPF, DKIM and DMARC** records so nobody can send email as @astropower24.com, a **CAA** record, and register lookalike domains.

**Honest limits**
- No app can be made impossible to decompile; the goal is that decompiling gains nothing, because the server holds all secrets and makes all decisions.
- **Root/jailbreak detection** is not added: on its own it is bypassed in minutes. The real upgrade is **Google Play Integrity + Apple App Attest**, where the server verifies each request comes from the genuine app on a genuine device. It needs a Google Cloud project and the Apple Developer account, so it fits after the store accounts exist (see REQUIREMENTS.md §8).
- Passkeys (WebAuthn) for admins would make admin phishing practically impossible; a good next step after launch.

## 7. Dependency audit (28 Oct 2026)

- Backend: `pip-audit` — **no known vulnerabilities**.
- App: `npm audit --omit=dev` reports 8 advisories (3 high, 5 low), all inside Expo's **command-line build tools** (`@expo/cli`, `node-forge`, `zod`, `deepmerge`). None of these packages are in the app that ships to phones or the browser. Expo is on the latest 58.0.x patch; re-run the audit monthly and update when Expo releases fixes.

## 8. What is still open — decisions, not code

1. **SMS credentials** for mobile login codes. The MSG91 and Twilio integrations are built; they need an account and an approved DLT sender ID and template (`REQUIREMENTS.md` §4). Until then production logins use email.
1. **Voice-call provider.** Until one is connected, calls are switched off automatically in production so nobody is billed for a call that never connected (`REQUIREMENTS.md` §5).
2. **Rate limits are per process.** Fine for the single API worker in `DEPLOY.md`; move to Redis before running several workers.
3. **Backups and the encryption key.** Back up the database and `UPLOADS_DIR` daily, off the server, and keep `DATA_ENCRYPTION_KEY` in a password manager: without it, ID documents can't be read.
4. **Legal review** of the in-app Privacy & terms summary.
5. **The demo builds** in `builds/` talk to a laptop over plain http on purpose. Rebuild with the `https://` VPS URL before giving the app to anyone else.

## 9. Pre-launch checklist

- [ ] `backend/.env` from `.env.example` with `APP_ENV=production`; the API starts with no "Refusing to start".
- [ ] `DATA_ENCRYPTION_KEY` generated and stored in a password manager.
- [ ] HTTPS on API and web (Let's Encrypt), HTTP redirected, CSP header from `DEPLOY.md` in place.
- [ ] `TRUST_PROXY=true` behind nginx.
- [ ] First sign-in: change admin password, **turn on two-step sign-in**.
- [ ] Razorpay live keys + webhook secret; webhook registered; one Re 1 payment verified end to end.
- [ ] Email tested (Brevo API key or SMTP); SMS gateway (MSG91 + DLT) decided.
- [ ] Google sign-in client IDs listed in `GOOGLE_CLIENT_IDS` (tokens for any other client are refused).
- [ ] Support email and phone filled in under Settings.
- [ ] Privacy & terms approved by your legal adviser.
- [ ] Daily backups scheduled and one restore tested.
- [ ] Apps rebuilt with the `https://` API URL and signed with your own keystore / Apple certificate.

## Demo server

The public demo (`DEPLOY.md` → "Demo VPS") runs with development settings but is not open to everyone:
`DEMO_KEY` keeps the one-tap demo logins and on-screen OTP codes to builds that carry the key, nginx rate-limits
the sign-in endpoints and fail2ban bans repeat offenders, traffic is HTTPS only and the demo app pins the
certificate authority. The demo website is served from the same origin as the API with the full set of browser
hardening headers (HSTS, strict Content-Security-Policy with no inline or eval'd scripts, no framing, no referrer,
camera/microphone/location off) and CORS restricted to that one origin; see `DEPLOY.md` → "Demo VPS". Nothing in it is real: no SMS, test-mode payments, sample people. Change the demo admin
password in Settings if the demo stays up for long.
