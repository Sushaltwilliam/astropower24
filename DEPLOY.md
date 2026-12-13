# Deploying AstroPower24 to a VPS

One Ubuntu VPS runs everything: PostgreSQL, the FastAPI backend behind nginx with HTTPS, and the web build as static files. The phone apps talk to the same API. Follow the steps in order; `SECURITY.md` explains why each setting matters.

## 1. Server basics

```bash
sudo apt update && sudo apt install -y python3.12-venv postgresql nginx certbot python3-certbot-nginx
sudo adduser --system --group --home /srv/astropower24 astro
```

DNS: point `api.astropower24.com` (API) and `app.astropower24.com` (web app) at the server.

## 2. Database

```bash
sudo -u postgres psql -c "CREATE USER astro WITH PASSWORD 'choose-a-strong-password';"
sudo -u postgres psql -c "CREATE DATABASE astropower24 OWNER astro;"
```

## 3. Backend

```bash
sudo -u astro git clone <your repo> /srv/astropower24/app   # or copy the folder
cd /srv/astropower24/app/backend
sudo -u astro python3 -m venv venv && sudo -u astro venv/bin/pip install -r requirements.txt
sudo -u astro cp .env.example .env && sudo -u astro nano .env
sudo -u astro mkdir -p /srv/astropower24/uploads && sudo chmod 700 /srv/astropower24/uploads
```

In `.env` set at least:

```
APP_ENV=production
DATABASE_URL=postgresql+psycopg://astro:<password>@127.0.0.1:5432/astropower24
JWT_SECRET=<output of: openssl rand -hex 32>
DATA_ENCRYPTION_KEY=<output of the Fernet command in .env.example>   # keep a copy offline
CORS_ORIGINS=https://app.astropower24.com
TRUST_PROXY=true
ADMIN_EMAIL=<your admin email>
ADMIN_PASSWORD=<10+ characters, letters and numbers>
OTP_DEBUG=false
DEMO_ENABLED=false
MOCK_CALLS_ENABLED=false
BREVO_API_KEY=...            # or SMTP_HOST/SMTP_USER/SMTP_PASSWORD for another relay
SMTP_FROM=noreply@astropower24.com  # must match the verified sender in Brevo
SMTP_FROM_NAME=AstroPower24
BREVO_SOURCE_ADDRESS=0.0.0.0 # use IPv4 when only the server's IPv4 is authorized in Brevo
GOOGLE_CLIENT_IDS=...        # optional: web,android,ios OAuth client IDs for Google sign-in
SMS_PROVIDER=msg91 MSG91_AUTH_KEY=... MSG91_TEMPLATE_ID=...
RAZORPAY_KEY_ID=rzp_live_... RAZORPAY_KEY_SECRET=... RAZORPAY_WEBHOOK_SECRET=...
UPLOADS_DIR=/srv/astropower24/uploads
```

For MSG91's default OTP Widget, replace the SMS settings with
`SMS_PROVIDER=msg91_widget`, `MSG91_AUTH_KEY=<server authkey>` and
`MSG91_WIDGET_ID=<widget ID>`. Configure the widget for six-digit SMS codes and
the intended request-origin countries, and set a usage cap in MSG91 before enabling it. If its
authkey allows only the VPS's IPv4, set `MSG91_SOURCE_ADDRESS=0.0.0.0`.
MSG91's country restriction checks the originating IP, not the recipient's phone
country. The mobile VPS is located in France, so its widget allows India and France
while the API key remains restricted to `169.58.171.158`. The backend separately
rejects non-Indian or invalid mobile numbers before calling MSG91. The approved
widget cap is ₹100/month. See [MSG91's country restriction documentation](https://msg91.com/help/sendotp/country-wise).
The server keeps challenge IDs private, verifies both the code and the phone
identity through MSG91, and enforces the app's OTP expiry and attempt limits.
The existing APK and demo web login screens work with this server integration;
no provider credentials belong in the client build. On startup the existing
column migration adds nullable provider fields to `otp_codes`, preserving old
email and SMS challenges. The branded Flow configuration remains supported.

`/etc/systemd/system/astropower24.service`:

```ini
[Unit]
Description=AstroPower24 API
After=network.target postgresql.service

[Service]
User=astro
WorkingDirectory=/srv/astropower24/app/backend
EnvironmentFile=/srv/astropower24/app/backend/.env
# One worker: the live chat hub and rate limits are in-process (see SECURITY.md §6).
ExecStart=/srv/astropower24/app/backend/venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8010 --proxy-headers --forwarded-allow-ips 127.0.0.1 --ws-max-size 65536 --no-server-header
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/srv/astropower24/uploads

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now astropower24
sudo journalctl -u astropower24 -n 30   # must show "Application startup complete", no "Refusing to start"
```

## 4. nginx + HTTPS

`/etc/nginx/sites-available/astropower24`:

```nginx
# Hide the nginx version, and slow down login floods before they reach the API
server_tokens off;
limit_req_zone $binary_remote_addr zone=ap24_auth:10m rate=10r/m;
limit_req_zone $binary_remote_addr zone=ap24_api:10m rate=20r/s;

# API
server {
    listen 80;
    server_name api.astropower24.com;
    client_max_body_size 6m;            # ID uploads are capped at 5 MB by the API

    location /api/auth/ {
        limit_req zone=ap24_auth burst=10 nodelay;
        limit_req_status 429;
        proxy_pass http://127.0.0.1:8010;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /api/ {
        limit_req zone=ap24_api burst=40 nodelay;
        proxy_pass http://127.0.0.1:8010;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;   # the API trusts this (TRUST_PROXY=true)
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;          # WebSockets for live chat
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600;
    }
    location / { return 404; }
}

# Web app (static export)
server {
    listen 80;
    server_name app.astropower24.com;
    root /srv/astropower24/web;
    index index.html;
    location / { try_files $uri /index.html; }
    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options DENY always;
    add_header Referrer-Policy no-referrer always;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    # Only our own code, Razorpay checkout and our API may run or be contacted from the web app.
    add_header Content-Security-Policy "default-src 'self'; script-src 'self' https://checkout.razorpay.com; connect-src 'self' https://api.astropower24.com wss://api.astropower24.com https://*.razorpay.com; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-src https://api.razorpay.com https://checkout.razorpay.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self' https://api.razorpay.com" always;
}
```

```bash
sudo ln -s /etc/nginx/sites-available/astropower24 /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d api.astropower24.com -d app.astropower24.com   # adds HTTPS + redirect
```

Never add a `location /uploads` block: ID documents are served only through the API, to admins.

## 4b. Lock the server down

```bash
ssh-copy-id you@<server>          # from your Mac first: key login must work before passwords are switched off
sudo bash /srv/astropower24/app/deploy/harden.sh
```

Firewall (only 22/80/443 open; PostgreSQL and the API stay on localhost), SSH keys only with no root login, fail2ban for SSH and the login endpoints, automatic security updates, private permissions on `.env` and uploads.

Optional but strongly recommended: set `ADMIN_ALLOWED_IPS` in `.env` to your office/home IPs so the admin portal is unusable from anywhere else, even with a phished password.

## 4c. Stop people faking your emails and website (anti-phishing)

Add these DNS records for `astropower24.com` (your email provider shows the exact SPF and DKIM values):

| Type | Name | Value |
| --- | --- | --- |
| TXT | `@` | SPF, e.g. `v=spf1 include:zoho.in ~all` (one record listing every service that sends your mail) |
| TXT | `<selector>._domainkey` | DKIM public key from the email provider |
| TXT | `_dmarc` | `v=DMARC1; p=quarantine; rua=mailto:dmarc@astropower24.com` → move to `p=reject` after two clean weeks |
| CAA | `@` | `0 issue "letsencrypt.org"` (only Let's Encrypt may issue certificates for your domain) |

With DMARC at `reject`, Gmail and others refuse fake "AstroPower24" emails. Also register the obvious lookalike domains (e.g. `astropower24.in`) and point them to the real site, and keep a list of your only official numbers and domains in Admin → Settings → Support contacts (the app shows them in Help).

## 4d. Certificate pinning for the phone apps

Once HTTPS is live, get the hashes and build with them:

```bash
deploy/pins.sh api.astropower24.com      # prints a hash for every certificate in the chain
```

Use the Let's Encrypt intermediate/root hashes (they survive renewals) plus a backup, then build with
`API_PINS=<hash1>,<hash2>` (`API_PIN_TYPE=ca` is the default). The apps will then refuse any server that isn't yours, even through a "trusted" proxy. Android pins expire a year after each build, so ship an update at least yearly.

## 5. Web build

On your Mac:

```bash
cd app
EXPO_PUBLIC_API_URL=https://api.astropower24.com/api npx expo export -p web
rsync -av --delete dist/ astro@<server>:/srv/astropower24/web/
```

## 6. Phone apps

The API URL is baked in at build time, so build again whenever it changes:

```bash
cd app
EXPO_PUBLIC_API_URL=https://api.astropower24.com/api API_PINS=<hash1>,<hash2> EAS_PROJECT_ID=<id> npx expo prebuild --clean
```

- **Android APK (sideload / testing):** `cd android && ./gradlew assembleRelease` → `android/app/build/outputs/apk/release/app-release.apk`. For the Play Store build an AAB (`bundleRelease`) and sign it with your own keystore: put it under `android/app/` and fill in `signingConfigs.release` in `android/app/build.gradle`. The current build signs with the debug keystore, which is fine for sideloading only.
- **iOS:** needs an Apple Developer account. Either `npx expo run:ios --configuration Release --device` with your team selected in Xcode, or EAS Build (`npx eas build -p ios`).

With an `https://` URL the builds automatically disallow plain-http traffic (`app/app.config.js`).

## 7. After the first start

1. Sign in to the web app at `/admin-login`, open **Settings**, change the admin password, then **Set up two-step sign-in** with an authenticator app. Fill in support contacts, check commission, GST and packs.
2. Register the Razorpay webhook: `https://api.astropower24.com/api/payments/razorpay/webhook`, events `payment.captured`, `order.paid` and `payment.failed`, secret = `RAZORPAY_WEBHOOK_SECRET`. Admin → Finance → Payment history then shows every attempt with its Razorpay IDs, GST and a CSV export.
3. Make one small real recharge and one chat consultation between two test accounts; check the wallet ledger and the activity log.
4. Schedule backups: `pg_dump astropower24` plus `/srv/astropower24/uploads`, daily, kept off the server.

## Recovery commands (run on the server)

```bash
cd /srv/astropower24/app/backend
sudo -u astro venv/bin/python -m app.manage reset-2fa admin@astropower24.com        # admin lost their phone
sudo -u astro venv/bin/python -m app.manage reset-password admin@astropower24.com   # admin forgot the password
sudo -u astro venv/bin/python -m app.manage encrypt-old-documents                   # once, after upgrading
```

Each is written to the activity log and signs that admin out everywhere.

## Updating later

```bash
cd /srv/astropower24/app && sudo -u astro git pull
sudo -u astro backend/venv/bin/pip install -r backend/requirements.txt
sudo systemctl restart astropower24
```

New database columns are added automatically at start-up (`add_missing_columns` in `backend/app/main.py`); tables are never dropped.


## Demo VPS (169.58.171.158)

A mobile instance, not the production setup above: `APP_ENV=development` and SQLite in
`/srv/astropower24/data`. OTP debug codes and demo logins are off. Live Razorpay keys are configured;
no real payment has been verified during the functional fixes. The server hosts other sites on 80/443. Since 6 November 2026 the app is at
`https://app.astropower24.com` (GoDaddy A record `app` → 169.58.171.158): the web app at `/`, the API under `/api`,
voice at `/voice/`. One Let's Encrypt certificate (`certbot` name `app.astropower24.com`, webroot `/var/www/html`)
covers it and the old `169-58-171-158.sslip.io`, which both server blocks still answer so APKs built before the
domain keep working. Once nobody uses those, redirect the sslip name to the new address.

- Code: `/srv/astropower24/app/backend`, venv inside it, `.env` next to it (JWT secret, encryption key and `DEMO_KEY` were generated on the server).
- Service: `systemctl status astropower24`, logs `journalctl -u astropower24`. The unit runs the API with least privilege
  (`NoNewPrivileges`, `PrivateTmp`, `PrivateDevices`, `ProtectSystem=strict`, `ProtectHome`, `ProtectKernel*`, `ProtectControlGroups`,
  `ProtectClock`, `ProtectHostname`, `ProtectProc=invisible`, `RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX`, `RestrictNamespaces`,
  `RestrictRealtime`, `RestrictSUIDSGID`, `LockPersonality`, `SystemCallArchitectures=native`, `SystemCallFilter=@system-service`
  minus `@privileged @resources`, empty `CapabilityBoundingSet`, `UMask=0077`) and may write only `ReadWritePaths=/srv/astropower24/uploads
  /srv/astropower24/data`. Check it with `systemd-analyze security astropower24` (1.3 OK). Use the same block in production.
- nginx: `/etc/nginx/sites-available/astropower24-demo` — 80 redirects to 443; 443 serves the static web export
  from `/srv/astropower24/web` (`try_files` → `index.html`, hashed bundles cached a year, `index.html` never,
  `metadata.json` and dotfiles denied) and proxies `/api/` to 127.0.0.1:8010. TLS 1.2/1.3, `server_tokens off`,
  `limit_req` 10/min on `/api/auth/*` and `/api/admin/login`, 20/s on the API, 30/s on files, 30 connections per IP.
- Browser headers on every response: HSTS, `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`,
  `Permissions-Policy` (same-origin microphone allowed; camera/location off), `Cross-Origin-Opener-Policy`, and a Content-Security-Policy that
  allows scripts only from the site itself and `checkout.razorpay.com`, connections only to the site and Razorpay,
  no inline or eval'd scripts, no framing. The web app and API share one origin, so CORS is set to exactly
  `https://app.astropower24.com,https://169-58-171-158.sslip.io` (`CORS_ORIGINS` in `.env`); other origins get no CORS headers.
- fail2ban jail `astropower24`: 20 × 401/403/429 on `/api/` within 10 min → 1 hour ban (`fail2ban-client status astropower24`).
- Certificate renewal: certbot timer + `/etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh`.
- Backups: `/etc/cron.daily/astropower24-backup` keeps 14 daily SQLite copies in `/srv/astropower24/backups`.
- Demo helpers require `DEMO_ENABLED=true`, development mode, no live Razorpay key, and the correct
  `X-Demo-Key` when a key is configured. They are disabled on this server; the public web/APK builds contain no demo key.
- Internet voice uses the dedicated `ap24-voice` LiveKit container and `/voice/` signaling proxy.
  `MOCK_CALLS_ENABLED=true` is only for isolated development tests and is ignored with live Razorpay keys or production mode.
- The 1.1.0 sideload APK uses normal HTTPS certificate validation and disables cleartext traffic.
  This build does not set additional certificate pins.
- Redeploy from this Mac: `deploy/demo-vps.sh [--no-web]` — exports the public web app, uploads it and
  the backend, and restarts the API. Previous hashed bundles are retained; the new index is published last.
  Only use the destructive `--fresh` option when an explicit demo-data reset is intended.

To turn it into production: point a real domain at the server, issue its certificate the same way, switch `.env`
to the production values above (`APP_ENV=production`, PostgreSQL, `OTP_DEBUG=false`, real CORS origin, live
Razorpay keys), and rebuild the apps with the https URL and pins.

## Mobile internet voice and notifications (1.1.0)

These services belong only to the mobile instance at `app.astropower24.com`.
Do not deploy this repository to the separate `astropower24.com` website.

`deploy/mobile-voice.sh` configures the dedicated LiveKit container, its private
credentials, the mobile nginx virtual host, and ports TCP 7881 / UDP 7882 / UDP 443.
The API is private on port 7880; HTTPS/WSS signaling uses the existing mobile host.
Set `TELEPHONY_PROVIDER=livekit` after deploying the backend and compatible clients.
Existing containers are retained by the script; restart `ap24-voice` after a config
change only when no calls are active. Do not open its administration port publicly.
Clients without `X-App-Capabilities: internet-voice-v1` cannot start or accept these calls.

Accepting a request creates a two-person room without billing. Billing starts after
the server sees both participants with microphone tracks. Failure to connect within
75 seconds cancels free; disconnect/end closes the room and settles once. The
server checks active rooms about every six seconds and verifies signed LiveKit
webhooks. Query-token URLs must stay out of nginx and application logs. UDP and
direct TCP fallback are configured; TURN/TLS for networks blocking these paths is
not configured. Test representative customer mobile networks before a wider launch.

Firebase project `astropower24-mobile` supplies direct Android FCM. The Android
package is `com.astropower24.app`; download its `google-services.json` into `app/`
(ignored by git) before prebuilding. The server-only service account has
`roles/firebasecloudmessaging.admin`. Its private JSON stays at
`/srv/astropower24/secrets/fcm-service-account.json` with owner `astro`, mode 600;
set `FCM_PROJECT_ID` and `FCM_SERVICE_ACCOUNT_FILE` in the private backend `.env`.
Never bundle this service-account JSON in an APK, web export, or repository.

Web push uses `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY_FILE` and
`WEB_PUSH_SUBJECT`. The private PEM is also server-only, mode 600. The public
`push-worker.js` handles notifications without caching application pages.
Customer Profile, Astrologer Profile and Admin Settings provide notification
enable/disable and a test action. Registrations are removed on sign-out; users
must allow the app/browser OS notification permission. Browser delivery depends
on browser and OS support. iOS/APNs is not provisioned in this Android release.

The local Android foreground service keeps microphone use visible during calls.
Its source is in `app/modules/ap24-call-service`, not generated Android output.
The exact ProGuard exclusion for `livekit.org.jni_zero.JniZeroJni` follows the
WebRTC dependency's R8 missing-class report; minification remains enabled.
Configure a private release signing key through EAS/configuration for Play Store
distribution. The current APK uses the existing debug keystore for sideload QA.

Wallet credit now requires a captured Razorpay payment matching the stored order,
amount, INR currency and no refund. Pending orders can be reconciled from Wallet;
callback/webhook retries cannot credit twice. Live checkout and webhook delivery
remain unverified until the client provides Razorpay access. The mobile webhook
secret is not yet configured. No real-money transaction was performed in this QA.

Launch prerequisites remain: replace the default admin password (user deferred),
configure and test the client's payment webhook/test-mode checkout, complete
production database/environment setup, and validate the final signed app on real
customer/astrologer devices. Current SQLite/development deployment is a test
instance even though demo login and OTP debug output are disabled.

## Incoming calls that ring like a phone call

Call requests ring the astrologer's phone with the native call screen, even when the app is closed or
the phone is locked: CallKit on iOS (woken by a VoIP push), a full-screen ringing notification on Android
(a data-only FCM message). Code: `app/modules/ap24-call-service` (native), `app/src/lib/incoming-calls.ts`,
`backend/app/notify.py` (`ring`, `stop_ringing`) and `backend/app/push_delivery.py`.

Use it with internet calls: `TELEPHONY_PROVIDER=livekit` (see above). With CallerDesk the app still rings,
then hands over to CallerDesk, which rings the astrologer's real phone.

Server:
1. `venv/bin/pip install -r requirements.txt` (adds HTTP/2 support for Apple's push service).
2. iOS: at developer.apple.com > Certificates, IDs & Profiles > Keys, create a key with
   "Apple Push Notifications service (APNs)" enabled, download the `.p8` once, copy it to the server
   (owner `astro`, mode 600) and set in `.env`:
   ```
   APNS_KEY_FILE=/srv/astropower24/secrets/AuthKey_XXXXXXXXXX.p8
   APNS_KEY_ID=XXXXXXXXXX
   APNS_TEAM_ID=45X45NLCD3
   ```
3. Android needs nothing new: it uses the existing FCM settings.
4. Restart the service.

Apps: build a new version (this is native code). Astrologers' phones register for ringing when they sign in.
Older app versions keep getting the ordinary "New call request" notification.

Google Play: the app uses the full-screen intent permission for incoming calls. In Play Console >
App content, declare it under "Full-screen intent" as a calling app.
