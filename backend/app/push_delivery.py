"""Native FCM and standards-based browser push. Credentials stay on the mobile server."""
import json
import logging
import threading
from pathlib import Path

import httpx

from .config import settings
from .db import SessionLocal
from .models import BrowserPush, PushToken

log = logging.getLogger(__name__)
_credentials = None
_credentials_path = None
_credential_lock = threading.Lock()


def fcm_configured():
    return bool(settings.fcm_project_id and settings.fcm_service_account_file
                and Path(settings.fcm_service_account_file).is_file())


def web_configured():
    return bool(settings.web_push_public_key and settings.web_push_private_key_file
                and Path(settings.web_push_private_key_file).is_file())


def _fcm_access_token():
    global _credentials, _credentials_path
    from google.oauth2 import service_account
    from google.auth.transport.requests import Request
    with _credential_lock:
        if _credentials is None or _credentials_path != settings.fcm_service_account_file:
            _credentials = service_account.Credentials.from_service_account_file(
                settings.fcm_service_account_file, scopes=['https://www.googleapis.com/auth/firebase.messaging'])
            _credentials_path = settings.fcm_service_account_file
        if not _credentials.valid:
            _credentials.refresh(Request())
        return _credentials.token


def deliver_fcm(messages):
    if not fcm_configured():
        return
    for message in messages:
        try:
            # Recheck ownership/presence: signing out can remove the registration while a job is queued.
            with SessionLocal() as db:
                if not db.query(PushToken).filter(PushToken.token == message['to'], PushToken.user_id == message['user_id'],
                                                 PushToken.provider.in_(('fcm', 'fcm-call'))).first():
                    continue
            payload = {'message': {'token': message['to'],
                'notification': {'title': message['title'], 'body': message['body']},
                'data': {'url': message['data']['url'], 'body': json.dumps(message['data'])},
                'android': {'priority': 'HIGH' if message['priority'] == 'high' else 'NORMAL',
                            'ttl': '60s' if message['priority'] == 'high' else '3600s',
                            'notification': {'channel_id': message['channelId'], 'sound': 'default'}}}}
            response = httpx.post(f'https://fcm.googleapis.com/v1/projects/{settings.fcm_project_id}/messages:send',
                headers={'Authorization': f'Bearer {_fcm_access_token()}'}, json=payload, timeout=15)
            if response.is_success:
                continue
            error = response.json().get('error', {})
            dead = any(d.get('errorCode') == 'UNREGISTERED' for d in error.get('details', []) if isinstance(d, dict))
            if dead:
                with SessionLocal() as db:
                    db.query(PushToken).filter_by(token=message['to'], user_id=message['user_id']).delete()
                    db.commit()
            log.warning('FCM notification rejected (HTTP %s)', response.status_code)
        except Exception:
            log.warning('FCM notification delivery failed')  # never log tokens or credentials


def deliver_browser(messages):
    if not web_configured():
        return
    from pywebpush import webpush, WebPushException
    for message in messages:
        with SessionLocal() as db:
            row = db.query(BrowserPush).filter_by(id=message['subscription_id'], user_id=message['user_id']).first()
            if not row:
                continue
            subscription = {'endpoint': row.endpoint, 'keys': row.keys}
        try:
            webpush(subscription_info=subscription,
                data=json.dumps({'title': message['title'], 'body': message['body'], 'url': message['url']}),
                vapid_private_key=settings.web_push_private_key_file,
                vapid_claims={'sub': settings.web_push_subject}, timeout=15,
                ttl=60 if message['urgent'] else 3600,
                headers={'Urgency': 'high' if message['urgent'] else 'normal'})
        except WebPushException as exc:
            status = exc.response.status_code if exc.response is not None else None
            if status in (404, 410):
                with SessionLocal() as db:
                    db.query(BrowserPush).filter_by(id=message['subscription_id'], user_id=message['user_id']).delete()
                    db.commit()
            log.warning('Browser notification rejected (HTTP %s)', status)
        except Exception:
            log.warning('Browser notification delivery failed')


# ---- Incoming calls: ring the astrologer's phone like a normal phone call ----------------------------
# iOS gets a VoIP (PushKit) push straight from Apple, which wakes the app and shows the CallKit call screen.
# Android gets a data-only FCM message, which the app turns into a full-screen ringing notification.
# These are separate from the ordinary notifications above: iOS stops delivering VoIP pushes to an app that
# receives one without showing a call, so only call requests and their cancellations go this way.
APNS_HOSTS = ('api.push.apple.com', 'api.sandbox.push.apple.com')
_apns_jwt: tuple[str, float] | None = None
_apns_lock = threading.Lock()


def apns_configured():
    return bool(settings.apns_key_id and settings.apns_team_id and settings.apns_key_file
                and Path(settings.apns_key_file).is_file())


def _apns_token():
    """Apple accepts a provider token for up to an hour and refuses new ones more often than every 20 minutes."""
    global _apns_jwt
    import time
    import jwt
    with _apns_lock:
        if _apns_jwt is None or time.time() - _apns_jwt[1] > 45 * 60:
            key = Path(settings.apns_key_file).read_text()
            issued = time.time()
            token = jwt.encode({'iss': settings.apns_team_id, 'iat': int(issued)}, key, algorithm='ES256',
                               headers={'kid': settings.apns_key_id})
            _apns_jwt = (token, issued)
        return _apns_jwt[0]


def deliver_voip(messages):
    """messages: [{'to': token, 'user_id': id, 'payload': {...}}]. Production first, then the sandbox: tokens
    from development-signed builds (Xcode runs) only work on the sandbox host, App Store builds only on production."""
    if not apns_configured():
        return
    try:
        client = httpx.Client(http2=True, timeout=10)
    except ImportError:
        log.warning('VoIP push needs HTTP/2: pip install "httpx[http2]"')
        return
    with client:
        for message in messages:
            try:
                with SessionLocal() as db:
                    if not db.query(PushToken).filter_by(token=message['to'], user_id=message['user_id'], provider='apns-voip').first():
                        continue
                headers = {'authorization': f'bearer {_apns_token()}', 'apns-topic': f'{settings.apns_bundle_id}.voip',
                           'apns-push-type': 'voip', 'apns-priority': '10', 'apns-expiration': '0'}
                reason = ''
                for host in APNS_HOSTS:
                    response = client.post(f'https://{host}/3/device/{message["to"]}', headers=headers, json=message['payload'])
                    if response.status_code == 200:
                        reason = ''
                        break
                    reason = (response.json() if response.content else {}).get('reason', str(response.status_code))
                    if reason != 'BadDeviceToken':
                        break  # only a wrong environment is worth trying on the other host
                if reason in ('BadDeviceToken', 'Unregistered', 'DeviceTokenNotForTopic'):
                    with SessionLocal() as db:
                        db.query(PushToken).filter_by(token=message['to'], user_id=message['user_id']).delete()
                        db.commit()
                if reason:
                    log.warning('VoIP push rejected (%s)', reason)
            except Exception:
                log.warning('VoIP push delivery failed')  # never log tokens or keys


def deliver_fcm_call(messages):
    """messages: [{'to': token, 'user_id': id, 'data': {str: str}}]. Data-only and high priority, so the app's
    own messaging service runs even when the app is closed, and nothing is shown unless the app shows it."""
    if not fcm_configured():
        return
    for message in messages:
        try:
            with SessionLocal() as db:
                if not db.query(PushToken).filter_by(token=message['to'], user_id=message['user_id'], provider='fcm-call').first():
                    continue
            payload = {'message': {'token': message['to'], 'data': message['data'],
                                   'android': {'priority': 'HIGH', 'ttl': '60s'}}}
            response = httpx.post(f'https://fcm.googleapis.com/v1/projects/{settings.fcm_project_id}/messages:send',
                headers={'Authorization': f'Bearer {_fcm_access_token()}'}, json=payload, timeout=15)
            if not response.is_success:
                log.warning('FCM call message rejected (HTTP %s)', response.status_code)
        except Exception:
            log.warning('FCM call message delivery failed')
