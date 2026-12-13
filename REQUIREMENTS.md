# AstroPower24 — what is needed to go live

The app code is complete: customer app, astrologer app and master admin, on Android, iPhone and the web, with payments, live chat, login codes by SMS and email, push notifications, and the safety layer in `SECURITY.md`. Everything below is **an account, a credential, a decision or a document** that only the business can provide. Each item says where it goes once you have it.

Legend: 🔴 needed before launch · 🟠 needed for a specific feature · 🟢 recommended

---

## 1. Business and legal

| | Item | Why | Notes |
| --- | --- | --- | --- |
| 🔴 | Registered business (company / LLP / proprietorship), PAN, bank account | Razorpay, Apple, Google and DLT all verify the business | Use the same legal name everywhere |
| 🔴 | GST registration | The app charges 18% GST on recharges and the invoices need a GSTIN | GST % is editable in Admin → Settings |
| 🔴 | Privacy policy, Terms of use, Refund policy — reviewed by a lawyer | Required by Apple, Google and Razorpay; DPDP Act compliance | The in-app Privacy & terms screen is a plain-language summary to start from |
| 🔴 | Public website pages: Privacy, Terms, Refund, Contact (with address) | Razorpay and the app stores check these URLs | Can be simple pages on astropower24.com |
| 🔴 | Support email and phone number | Shown in the app; stores require a support contact | Enter in Admin → Settings → Support contacts |
| 🟢 | Astrologer agreement (commission, payouts, conduct, tax/TDS) | Signed by each astrologer at onboarding | Commission % is set in Admin → Settings |

## 2. Server and domain

| | Item | Where it goes |
| --- | --- | --- |
| 🔴 | VPS (you have Hostinger) — Ubuntu 24.04, at least 2 vCPU / 4 GB RAM / 40 GB disk | Follow `DEPLOY.md` |
| 🔴 | Domain DNS: `api.astropower24.com` and `app.astropower24.com` pointing at the VPS | nginx + free Let's Encrypt HTTPS (`DEPLOY.md` §4) |
| 🔴 | PostgreSQL on the VPS | `DATABASE_URL` in `backend/.env` |
| 🔴 | Secrets generated on the server: `JWT_SECRET`, `DATA_ENCRYPTION_KEY`, admin email + password | `backend/.env`; keep `DATA_ENCRYPTION_KEY` in a password manager |
| 🔴 | Daily off-server backups (database + uploads folder) | Hostinger backups or any S3-compatible storage |
| 🔴 | SSH key login to the VPS, then run `deploy/harden.sh` | Firewall, no passwords, fail2ban, auto updates |
| 🔴 | DNS records SPF, DKIM, DMARC and CAA for astropower24.com | Stops fake emails in your name (`DEPLOY.md` §4c) |
| 🟢 | Your office/home IP addresses for `ADMIN_ALLOWED_IPS` | Admin portal usable only from there |
| 🟢 | Lookalike domains (e.g. astropower24.in) | Prevents phishing sites |

**Send me:** the VPS address once DNS is set, and I'll rebuild the apps against `https://api.astropower24.com`.

## 3. Payments — Razorpay

| | Item | Where it goes |
| --- | --- | --- |
| 🔴 | Razorpay account, business KYC completed, **live mode activated** | — |
| 🔴 | Live Key ID + Key Secret | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` |
| 🔴 | Webhook: URL `https://api.astropower24.com/api/payments/razorpay/webhook`, events `payment.captured`, `order.paid` and `payment.failed`, plus its secret | `RAZORPAY_WEBHOOK_SECRET` |
| 🟢 | RazorpayX (for automatic astrologer payouts) | Today payouts are approved in Admin and paid by bank transfer manually |

Never send live keys in chat or email; paste them straight into `backend/.env` on the server.

The webhook secret is not optional: with Razorpay keys set and no `RAZORPAY_WEBHOOK_SECRET`, the production
server refuses to start, because the signed webhook is the backup path that credits a customer whose app
closed mid-payment. The admin portal's Finance page shows whether it is set, and a 30-minute check settles
any payment whose confirmation still went missing. Recharge limits (smallest, largest, per day, attempts per
hour) are in Settings and can be tightened for launch.

## 4. Login codes

| | Item | Where it goes |
| --- | --- | --- |
| 🔴 | **Email — Brevo** (free tier to start): create an account, verify the domain astropower24.com (Brevo shows the DNS records), then SMTP & API → create an API key. Used for login codes, recharge receipts, payout and support notices and new-sign-in alerts | `BREVO_API_KEY`, `SMTP_FROM=no-reply@astropower24.com` (any other SMTP relay works via `SMTP_*`) |
| 🟢 | **Google sign-in**: in Google Cloud Console → APIs & Services → Credentials, create OAuth client IDs: Web application, Android (package `com.astropower24.app` + release keystore SHA-1), iOS (bundle `com.astropower24.app`). Set the OAuth consent screen to External with the privacy and terms URLs | Server: `GOOGLE_CLIENT_IDS=<web>,<android>,<ios>`. App builds: `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`, `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID`, `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`. Without them the button is hidden |
| 🔴 | **SMS for mobile login** — India requires **DLT registration** with a telecom operator: register the business (entity), a 6-letter sender ID (e.g. `APOWER`) and an OTP content template. Allow 1–2 weeks. | — |
| 🔴 | SMS provider account — **MSG91** (recommended for India) or Twilio | `SMS_PROVIDER=msg91`, `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID` (template text must contain `##otp##`) — or `SMS_PROVIDER=twilio`, `TWILIO_*` |

Until SMS is ready, customers and astrologers can sign in with their email address; the app says so when someone enters a mobile number.

## 5. Voice calls — the one open decision 🟠

The call feature (masked numbers, per-minute billing, auto hang-up when the wallet runs out) is built against a provider interface. **Until a provider is connected, calls are switched off automatically in production** (the Call buttons hide or show "Calls coming soon"; chat works fully), so nobody can be billed for a call that never connected.

Decide one of:
- **Cisco** (original plan): confirm the product (Webex Calling, Webex Connect / CPaaS, or CUCM), and provide API credentials, virtual numbers for masking, and the call-status webhook format.
- **An Indian masked-calling provider** such as Exotel, Knowlarity or Plivo — usually faster to set up: API key/token, account SID, and one or more virtual numbers.

Then I add that provider in `backend/app/telephony.py` (one class: start call, hang up, status webhook) and set `TELEPHONY_PROVIDER`.

## 6. App stores and push notifications

| | Item | Notes |
| --- | --- | --- |
| 🔴 | **Google Play Console** account (USD 25, one time) | An **organisation** account avoids the rule that new personal accounts must run a 14-day closed test with 12 testers |
| 🔴 | **Apple Developer Program** (USD 99 / year), organisation enrolment | Needs a **D-U-N-S number** for the business (free, takes a few days) |
| 🔴 | **Expo account** (free) and an EAS project: `npx eas init` | Gives the `EAS_PROJECT_ID` used for builds and push |
| 🔴 | **Firebase project** → FCM v1 service-account key, uploaded to the Expo project | Android push notifications |
| 🔴 | **APNs key** from the Apple Developer account, uploaded to the Expo project | iPhone push notifications |
| 🔴 | Android release keystore (EAS can create and store it) | Signs the Play Store build; never lose it |
| 🔴 | Store listing: app name, short and long description, category (Lifestyle), screenshots (already in `client-ui/screens`), feature graphic, support URL, privacy URL | |
| 🔴 | Store privacy forms: Google **Data safety** and Apple **App Privacy** labels | Data collected: name, phone/email, birth details, chat messages, payment info (via Razorpay), ID documents (astrologers) |
| 🔴 | Content rating questionnaire; declare 18+ | |
| 🟢 | `EXPO_ACCESS_TOKEN` | Only if "enhanced push security" is turned on in Expo |

Already handled in the app for review: in-app account deletion, 18+ consent, Privacy & terms reachable before sign-up, no external payment links in chat.

## 7. Content and launch data

| | Item | Where it goes |
| --- | --- | --- |
| 🔴 | Real astrologers: each registers in the app with ID + bank details; you approve them | Admin → Experts |
| 🔴 | Final pricing: commission %, recharge packs, welcome bonus, minimum balance minutes, minimum payout | Admin → Settings |
| 🟢 | SMS cost per OTP (what MSG91/Twilio charges per text) so the dashboard shows login-SMS spend | Admin → Settings → Login messages |
| 🔴 | Admin turns on **two-step sign-in** at first login | Admin → Settings |
| 🟢 | Real photos of astrologers (the demo uses sample photos) | Astrologer → Profile → Public profile |

## 8. Optional upgrades (not required for launch)

- **Full Kundli chart** (ascendant, moon sign, nakshatra, dashas): needs an astronomy library and a place-to-coordinates lookup (e.g. Google Maps Geocoding API key). Today the app shows the Vedic sun sign and routes customers to a Vedic astrologer.
- **Crash and error reporting** (Sentry, free tier) and analytics.
- **Google Play Integrity + Apple App Attest** (server checks each request comes from the genuine app on a real device): needs a Google Cloud project and the Apple Developer account.
- **Passkeys for admins** (phishing-proof sign-in).
- **Automatic payouts** via RazorpayX.
- **Hindi / regional-language UI.**
- **Redis**, if you ever run more than one API server.

---

### What I need from you, in order

1. VPS + domain DNS ready → I deploy and rebuild the apps with the live URL.
2. Razorpay live keys and webhook secret.
3. SMTP details (email login works immediately), then MSG91 + DLT for SMS.
4. Expo account + Firebase project + Apple and Google developer accounts → store builds with push.
5. The voice-call provider decision.
6. Lawyer-approved policies and the support contacts.
