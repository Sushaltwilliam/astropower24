# Publishing AstroPower24 on Google Play

App: **AstroPower24** · package `com.astropower24.app` · version 1.1.0 (versionCode 3)
Bundle: <https://expo.dev/artifacts/eas/N2doxHj8MxEjz0vowZoNXARu0UOytoLzZdvlJYc_guU.aab>

Answers below are drafted from the app's code (November 2026). Check each one against how you actually run the business before submitting; you are responsible for the declarations.

---

## 0. Before you start

| Item | Status | Action |
| --- | --- | --- |
| Play developer account | ? | Create at <https://play.google.com/console/signup> ($25 one-time). An **Organization** account (needs a D-U-N-S number) is better for a business that takes payments. |
| Privacy policy URL | ❌ Missing | Google needs a public web page. `https://app.astropower24.com/legal` exists but is a draft summary ("should be approved by your legal adviser"). Publish a full policy, e.g. at `https://astropower24.com/privacy-policy`. |
| Account deletion URL | ✅ Live | `https://app.astropower24.com/api/account-deletion` |
| Support email | ❌ Empty | Set it in Admin → Settings → Support contacts. The deletion page and Help screen show it. Play also requires a contact email. |
| Reviewer login | ⚠️ Add to server | Mobile `0123456789`, OTP `123456`. Add the two lines from **Testing credentials** below to the server `.env` and restart the API. |
| 512×512 icon | ✅ | `play-store/icon-512.png` |
| Feature graphic 1024×500 | ❌ | Make one in Canva/Figma with the logo (`app/assets/brand/logo-full.png`) on the brand colour `#7A0E15`. |
| Phone screenshots (2–8) | ❌ | Take them from an Android phone or emulator running the app: welcome, home, expert profile, chat, wallet. |

**Personal developer accounts created after November 2023** must run a **closed test with at least 12 testers for 14 days** before Google allows a Production release. Organization accounts skip this.

---

## 1. Create the app

Play Console → **Create app**

- App name: `AstroPower24`
- Default language: English (United Kingdom) or English (India)
- App or game: **App**
- Free or paid: **Free** (customers pay for consultations inside the app)
- Accept the declarations

## 2. Upload the bundle

**Test and release → Testing → Internal testing → Create new release**

1. Accept **Play App Signing** (Google holds the final signing key; the EAS key becomes your upload key).
2. Upload the `.aab` above.
3. Release name: `1.1.0 (3)`. Release notes: `First release.`
4. Add testers (your Gmail addresses) → Save → Review → **Start rollout to Internal testing**.

Install it from the tester link on a real phone and run through login, recharge, chat and a call.

## 3. App content (Policy → App content)

### Privacy policy
Your full policy URL (see section 0).

### App access
**All or some functionality is restricted** → **Add instructions**, using the testing credentials below.

### Testing credentials

| | |
| --- | --- |
| Mobile number | `0123456789` |
| OTP code | `123456` |
| Role | Customer |

**1. Turn it on (server, once).** Add to `/srv/astropower24/app/backend/.env`:

```
REVIEW_LOGIN_CONTACTS=0123456789
REVIEW_LOGIN_CODE=123456
```

Then run `sudo systemctl restart astropower24`. This number now signs in with `123456` and no SMS is sent. Every other number still needs a real SMS code. Each use is written to the activity log.

**2. Paste into Play Console → App content → App access → Add instructions:**

```
Instruction name: Test customer login
Username: 0123456789
Password: 123456
Any other information:
On the sign-in screen, enter 0123456789 in "Mobile number or email" and tap Continue.
Enter 123456 as the verification code and tap "Verify and sign in".
No SMS is sent to this number. On first sign-in, enter any name and accept the terms.
```

**3. Before you submit:** sign in once yourself with these details on a phone, then add some wallet balance to this account from the admin portal so reviewers can open a paid chat or call.

Keep `REVIEW_LOGIN_*` on while Google reviews each release. You can clear both values between reviews if you prefer.

### Ads
**Yes, my app contains ads.** Astrologers pay for promoted profiles labelled "Ad" on Home and Experts. If you decide these count only as first-party promotions, answer No, but Yes is the safer answer.

### Content rating
Start the IARC questionnaire. Category: **All other app types**. Typical answers for this app:
- Violence, sexual content, profanity, drugs, gambling: **No**
- Users can interact or exchange content: **Yes** (chat and calls with astrologers)
- Shares user location: **No**
- Allows purchases of digital goods: **No** (consultations are real-time 1:1 services)

### Target audience
**18 and over** only (your Legal screen states the app is for adults 18+). Answer **No** to "appeals to children".

### News app: **No** · Government app: **No** · Health app: **No** (astrology is not a health service)

### Financial features
**My app doesn't provide any financial features.** The wallet is a prepaid balance spent only on AstroPower24 consultations.

### Foreground service permissions
The app declares `FOREGROUND_SERVICE_MICROPHONE`. Choose **Microphone**, describe:
> Keeps the microphone active during a live voice consultation the user started, so the call continues when the screen is off or the user switches apps. A persistent notification is shown for the whole call.

Google may ask for a short video: start a voice consultation, press Home, show the call notification.

### Data safety

Data is **encrypted in transit**: Yes (HTTPS only). Users **can request deletion**: Yes, deletion URL above.
Payments: card/UPI details are entered on Razorpay's page, not in the app, so they are not declared as collected.

| Data type | Collected | Shared | Optional? | Purpose |
| --- | --- | --- | --- | --- |
| Personal info → Name | Yes | No | Required | Account management, App functionality |
| Personal info → Email address | Yes | No | Optional (email login) | Account management |
| Personal info → Phone number | Yes | No | Required (phone login) | Account management, Fraud prevention |
| Personal info → Other info (birth date, time, place) | Yes | No | Optional | App functionality |
| Financial info → Purchase history (recharges) | Yes | No | Required | App functionality |
| Financial info → Other (astrologer bank/UPI details) | Yes | No | Required for astrologers | App functionality (payouts) |
| Messages → Other in-app messages (chat) | Yes | No | Required to use chat | App functionality, Fraud prevention |
| Audio → Voice or sound recordings (phone-call recordings) | Yes | No | Required for calls | App functionality, Fraud prevention |
| Files and docs (astrologer ID documents) | Yes | No | Required for astrologers | Fraud prevention (verification) |
| App activity → Other user-generated content (reviews) | Yes | No | Optional | App functionality |
| Device or other IDs (push token) | Yes | No | Optional | App functionality (notifications) |

"Shared" means sent to a third party for its own use. Razorpay, Firebase and the call provider process data on your behalf, so they count as service providers, not sharing.

### Government ID / Payments policy
Consultations use Razorpay rather than Google Play billing. Google allows this for **1:1 online paid services between two individuals that can't be replayed afterwards** ([Google Play payments policy FAQ](https://support.google.com/googleplay/android-developer/answer/10281818)). **Risk:** the app lets the astrologer play the phone-call recording, and chat history stays visible. A reviewer could treat that as "available for replay". If Google rejects the app for this, hide the recording button and past chat transcripts in the Android app. Admin-only access for disputes is lower risk.

## 4. Store listing (Grow → Store presence → Main store listing)

**App name** (30 max)
```
AstroPower24: Talk to Astrologer
```

**Short description** (80 max)
```
Chat or call verified astrologers. Vedic, Tarot, Numerology, Vastu. Pay per minute.
```

**Full description**
```
AstroPower24 connects you with verified astrologers for live, private consultations by chat or voice call.

TALK TO VERIFIED EXPERTS
Every astrologer completes identity verification before going live. Browse profiles, ratings and reviews, and filter by specialty, language and price.

CHAT OR CALL, PAY PER MINUTE
Recharge your wallet and pay only for the minutes you use, at the astrologer's listed rate. GST is shown before you pay. A session ends automatically when your balance runs out, so there are no surprise charges.

SPECIALTIES
Vedic astrology, Kundli, marriage and relationships, career, finance, Tarot, Numerology and Vastu.

FREE TOOLS
Daily horoscope, Kundli, Panchang, matching, numerology and tarot.

PRIVATE AND SAFE
- Your birth details are shown only to the astrologer you consult, and only during the consultation.
- Phone numbers are masked on calls.
- Contact details are hidden in chat so no one can take you off the platform.
- Payments are processed securely by Razorpay.
- Delete your account at any time from Me > Delete account.

FOR ASTROLOGERS
Register, complete verification, set your rates and go online to receive consultation requests. Track sessions and earnings and request payouts to your bank account.

Available in English and Hindi. For adults 18 and over. Astrology guidance is for personal insight and is not a substitute for medical, legal or financial advice.
```
Remove any line for a feature you are not offering at launch.

**App category:** Lifestyle · **Tags:** Astrology, Horoscope
**Contact details:** email (required), website `https://astropower24.com`, phone (optional)
**Graphics:** icon `play-store/icon-512.png`, feature graphic, phone screenshots.

**Countries:** Production → Countries/regions → **India** only to start, since prices are in INR and SMS login supports Indian numbers.

## 5. Go to production

1. Personal account: run a **Closed testing** track with 12+ testers for 14 days, then apply for production access in the Dashboard.
2. **Production → Create new release** → **Add from library** (pick the build you already uploaded) → Review → **Start rollout**.
3. Google's review usually takes a few days. Apps that take payments and use the microphone often take longer.

## 6. Later updates

1. Raise `versionCode` in `app/app.config.js` (3 → 4, and so on). Optionally raise `version` as well.
2. Build:
   ```bash
   cd app
   EAS_NO_VCS=1 npx eas-cli@latest build -p android --profile production
   ```
3. Upload the new `.aab` in Play Console, or set up `eas submit` with a Google service-account key.
