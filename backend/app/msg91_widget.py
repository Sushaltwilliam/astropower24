"""Server-only MSG91 OTP Widget integration, including verified-identity checks.

Uses the provider's default sender/template; no API credential or provider token
is sent to the APK or browser. See https://docs.msg91.com/otp-widget.
"""
import logging
import re

import httpx
from fastapi import HTTPException

from .config import settings

log = logging.getLogger("astropower24.msg91")
BASE_URL = "https://api.msg91.com/api/v5/widget/"
UNAVAILABLE = "We couldn't reach the SMS service. Please try again in a minute."


def _request(action: str, payload: dict) -> dict:
    if not settings.msg91_auth_key.strip():
        raise HTTPException(503, "Text messages aren't set up yet. Please sign in with your email.")
    try:
        headers = {"authkey": settings.msg91_auth_key, "accept": "application/json"}
        if settings.msg91_source_address:
            transport = httpx.HTTPTransport(local_address=settings.msg91_source_address)
            with httpx.Client(transport=transport, timeout=15) as client:
                response = client.post(BASE_URL + action, headers=headers, json=payload)
        else:
            response = httpx.post(BASE_URL + action, headers=headers, json=payload, timeout=15)
        response.raise_for_status()
        result = response.json()
        if not isinstance(result, dict):
            raise ValueError("Unexpected response shape")
        return result
    except (httpx.HTTPError, ValueError):
        # Never log request/response bodies: they contain codes, keys and access tokens.
        log.warning("MSG91 widget %s request failed", action)
        raise HTTPException(503, UNAVAILABLE) from None


def send(phone: str) -> str:
    # The widget's country restriction checks the caller's IP, not the SMS recipient.
    # Enforce the approved India-only delivery policy before contacting the provider.
    if not re.fullmatch(r"\+91[6-9][0-9]{9}", phone):
        raise HTTPException(400, "Enter a valid Indian mobile number (+91).")
    if not settings.msg91_widget_id.strip():
        raise HTTPException(503, "Text messages aren't set up yet. Please sign in with your email.")
    result = _request("sendOtp", {"widgetId": settings.msg91_widget_id,
                                  "identifier": phone.lstrip("+")})
    request_id = result.get("message")
    # MSG91 also reports errors inside HTTP 200 responses.
    if result.get("type") != "success" or not isinstance(request_id, str) or not 1 <= len(request_id) <= 128:
        raise HTTPException(503, "We couldn't send the code right now. Please try again in a minute.")
    return request_id


def verify(phone: str, request_id: str, widget_id: str, code: str) -> None:
    if not request_id or not widget_id or not re.fullmatch(r"[0-9]{6}", code):
        raise HTTPException(400, "Incorrect code")
    result = _request("verifyOtp", {"widgetId": widget_id, "reqId": request_id, "otp": code})
    if result.get("type") != "success":
        if str(result.get("code")) == "705":
            raise HTTPException(400, "Incorrect code")
        if str(result.get("code")) == "704":
            raise HTTPException(400, "Too many wrong attempts. Please request a new code.")
        raise HTTPException(503, UNAVAILABLE)
    token = result.get("message")
    if not isinstance(token, str) or not token or len(token) > 8192:
        raise HTTPException(503, UNAVAILABLE)
    identity = _request("verifyAccessToken", {"access-token": token})
    if identity.get("type") != "success":
        raise HTTPException(400, "Code could not be verified. Please request a new one.")
    identifier = identity.get("message")
    if not isinstance(identifier, str) or identifier.lstrip("+") != phone.lstrip("+"):
        raise HTTPException(400, "Code does not match this mobile number. Please request a new one.")
