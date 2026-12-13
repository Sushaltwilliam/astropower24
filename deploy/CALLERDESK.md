# Switching on phone calls (CallerDesk)

The code is in `backend/app/callerdesk.py` (calls, billing, polling) and
`backend/app/routers/callerdesk_events.py` (webhook). Calls stay off until all three values below are set.

## 1. Server settings

Add these to the backend `.env` on the server. Type them on the server yourself; never put them in the app or in chat.

```
TELEPHONY_PROVIDER=callerdesk
CALLERDESK_AUTHCODE=<API key from CallerDesk: Dashboard > API & Integration>
CALLERDESK_DESKPHONE=<the virtual number, as CallerDesk shows it>
CALLERDESK_WEBHOOK_TOKEN=<a long random secret, e.g. from: openssl rand -hex 24>
# optional, once CallerDesk tells you where its webhooks come from:
CALLERDESK_ALLOWED_IPS=1.2.3.4,5.6.7.8
```

Then restart the service (`systemctl restart astropower24`). `GET /api/app-info` should now show
`"calls_enabled": true, "call_mode": "phone"`.

## Astrologers are added to CallerDesk automatically

CallerDesk only rings its own **members** (agents). The server keeps them in step:
- **Approve** an astrologer: they are added as an active member (regular access) and put in the call group.
- **Suspend** or reject: their member is switched to inactive. Reinstating switches the same member back on.
- If a call is refused with "Agent on break/Inactive", the server sets the agent up and tries once more.
- Admin > astrologer page > **Phone calls** shows the state, with **Retry**.
- First switch-on, or to repair: `POST /api/admin/callerdesk/sync-all` (admin, after re-entering the password).

`CALLERDESK_GROUP_ID` picks the call group; empty uses the account's first group.
`CALLERDESK_ONLY_NUMBERS` (testing): if set, only those mobiles are dialled or added as members. Remove it at launch.

## 2. CallerDesk webhook

In CallerDesk: Dashboard > API & Integration > Webhooks > Create Webhook.

- URL: `https://<your domain>/api/telephony/callerdesk/<CALLERDESK_WEBHOOK_TOKEN>`
- Events: **Call Report** and **Live Call**
- Alert email: your support address

The secret in the URL is the only proof a request came from CallerDesk (its webhooks are not signed), so keep it private.
If the webhook is missed, the server also polls CallerDesk's live-call and call-report APIs every few seconds.

## 3. How a call works

1. The customer taps Call; the astrologer accepts.
2. CallerDesk rings the **astrologer first**, then the **customer**. Both phones show the virtual number.
3. Billing starts only when both are connected and uses CallerDesk's reported **talk time** (every started minute,
   after any free welcome minutes). Unanswered or failed calls cost nothing.
4. Both people hang up on their phones. CallerDesk has no hang-up API, so when the paid time (wallet or the
   customer's own limit) is used up, both get a "please hang up" message; talk beyond it is **not charged**.
5. The recording is kept on the session for the astrologer and admins (every view is logged).

Calls need Indian mobile numbers on both accounts.

## 4. First live test

On the demo: one customer account with balance, one astrologer online, both with real phones.
Place a call, talk for a little over a minute, hang up, and check:
- the session shows the right minutes and amount, and the wallet matches;
- the astrologer sees "Play call recording";
- the admin activity log shows `consultation.call_report`.

## Still to confirm with CallerDesk

- Is there any way to end a call, or cap its length, from our side? (Not in the public API.)
- Whether CallerDesk charges per member (each approved astrologer becomes one).
- The addresses its webhooks come from (for `CALLERDESK_ALLOWED_IPS`).
- That webhooks are included in your plan (listed as a premium feature).
