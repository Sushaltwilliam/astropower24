# AstroPower24 — demo guide

The local demo runs on this Mac with sample data and on-screen OTP codes. The separately hosted VPS app is described below.

## Demo on the VPS (no Mac needed)

The demo also runs on the VPS, with the same demo data and logins, on a real Let's Encrypt certificate
(the hostname resolves to the server's IP):

- Website: **https://app.astropower24.com** (since 6 November 2026; the old `https://169-58-171-158.sslip.io`
  still answers on the same certificate for APKs built before the domain) — the same app in the browser, phone or desktop. Works at any
  screen size: a floating tab bar on phones and tablets, a sidebar from 1024px up.
- API: `https://app.astropower24.com/api`. APKs up to 1.1.x were built against `https://169-58-171-158.sslip.io/api`;
  rebuild against the new address. The APK works on any Android phone with internet — nothing needs to run on this Mac.

What protects the demo server even though it is public: HTTPS only, certificate pinning in the APK, sign-in
endpoints limited to 10 requests a minute per IP (fail2ban bans repeat offenders for an hour), and the
one-tap demo logins answer only to builds that carry the demo key (anyone else gets 404).
It still uses test-mode payments; it is not the production setup in DEPLOY.md.

As of 3 November 2026, the VPS has real login delivery: Brevo email and MSG91's default SMS OTP
message. SMS is restricted to India with a ₹100 monthly widget cap. Credentials stay in the server's
private `.env`; the existing APK and web app use the same login API without a rebuild. `OTP_DEBUG=false`
prevents returning real codes on screen. Email delivery was tested; SMS delivery has not been tested.
The backend accepts codes for ten minutes with at most five verification attempts, even though the
provider widget's minimum expiry is fifteen minutes. Requesting a real mobile code uses the MSG91 wallet.

- Update the server after code changes: `deploy/demo-vps.sh` (add `--fresh` to reset the demo data).
- Logs on the server: `ssh root@169.58.171.158 journalctl -u astropower24 -n 50`.
- `deploy/demo-vps.sh` also exports the web app and uploads it; `--no-web` skips that (the export takes about a minute).

## Start (on this Mac)

```bash
cd "/Volumes/Ajith Crucial X9/astropower24-app"
./demo.sh --fresh
```

Use `--fresh` before each client meeting to reset the demo data. Stop with Ctrl+C.

## What's in the demo data

A fresh database already looks like a running business, so every screen has something to show:

- **10 approved experts** (6 online), plus **2 applicants** waiting under Admin → Experts → Pending (one with ID and bank missing) and one suspended profile.
- **12 customers** who joined over the last six weeks, each with recharges and a wallet balance.
- **Two weeks of finished chats and calls** with full transcripts, ratings and reviews, remedies on some, and three sessions from today — so the admin Overview shows sales today / 7 days / commission, and each expert's profile has reviews.
- **The demo customer (Ananya)** has Rs 650, two recharges, four past sessions (two with remedies from Acharya Arjun), one refunded call, one missed request, two favourite experts and two family profiles (mother, brother).
- **Support:** two open tickets (one asking for a refund) and one resolved with a reply.
- **Payouts:** two paid, two waiting for approval. **Activity** has a few admin actions.

The data is the same every time you reset, so screenshots and the walkthrough always match.

## Logins

| Who | Open | Sign in with |
| --- | --- | --- |
| Customer | http://localhost:8081 | `9999999999` |
| Astrologer | http://127.0.0.1:8081 | `9000000001` and pick **I'm an astrologer** |
| Admin | http://localhost:8081/admin-login | `admin@astropower24.local` / `admin12345` |

**Fastest:** the sign-in screen has a **Quick demo login** panel with one-tap **Customer**, **Astrologer** and **Admin** (master admin) buttons. It only appears on this local demo, never in the live app.

**Register new accounts:** tap **Register**, choose *As a customer* or *As an astrologer*, enter a name and a new mobile number. An astrologer also picks specialities, languages and experience, then lands on "Awaiting approval" until the admin approves them under **Experts**.

The customer and astrologer use two different addresses on purpose: put them in **two browser windows side by side** so each stays signed in and the client sees both ends of a live consultation.

**On a phone:** install *Expo Go*, connect to the same Wi-Fi as the Mac, and scan the QR code `demo.sh` prints.

**On the iPhone simulator (no phone needed):** with `demo.sh` running, press `i` in its terminal. Expo installs Expo Go on the booted simulator and opens the app there; the Quick demo login buttons work the same way.

## A 5-minute walkthrough

1. **Customer — home.** Greeting, wallet, Chat / Call / Kundli, online experts, top rated.
2. **Experts tab.** Search "Tarot", tap a specialty chip, switch sort to Price. Point out Online / Busy / Offline.
3. **Open Acharya Arjun Sharma** (astrologer `9000000001`). Show rating, experience, reviews, the pinned Call and Chat buttons. Tap **Chat**.
4. **Astrologer window.** The request appears instantly with the customer's birth details. Tap **Accept**.
5. **Chat both ways.** Type in each window; messages arrive live. Point out the timer and per-minute rate.
6. **End** from the customer side. Show the bill (per started minute), rate 5 stars.
7. **Wallet.** Balance went down, transaction listed. Tap Rs 500 → Pay (test mode adds it instantly).
8. **Astrologer → Earnings.** Their 60% share is there; show payout request.
9. **Admin.** Overview revenue and commission, Experts (approve / rates), Sessions (refund), Finance (commission %, recharge packs).

Optional: try **Call** instead of Chat to show the voice-call screen (the real phone bridge waits for the Cisco decision).

## New customer features to show

- **Welcome offer:** a brand-new customer sees "Your first 5 minutes are free" on Home and can start a chat with no balance (Admin → Settings sets the minutes).
- **What's on your mind?** on Home: tap Marriage, Career, Money… to see experts for that topic. Experts also filter by language.
- **Start sheet:** tapping Chat shows the price, how many minutes the wallet covers, who it's for (you or a family member) and an optional "stop at Rs 100/200/500" limit.
- **No reply, no charge:** if the astrologer accepts but doesn't reply within 2 minutes, the chat ends free.
- **Refunds:** after a paid session, "Request a refund" (within 24 hours) goes to Admin → Support with a one-tap Refund button.
- **Notify me / favourites:** heart an expert; on an offline one tap "Notify me when available".
- **Family profiles, My remedies, GST invoices** (Wallet → Invoice on a recharge), **daily horoscope** with a morning reminder, and **हिन्दी** under Me → App language (also on the sign-in screen).

## Good to say

- Customer, astrologer and admin are one app that works on Android, iPhone and the web.
- Billing runs on the server; it ends a session automatically when the wallet runs out.
- Still to connect for launch: Cisco voice, SMS for OTP, live Razorpay keys, push notifications.
- Security: see `SECURITY.md` for what protects accounts, money and documents, and `DEPLOY.md` for the VPS setup.
