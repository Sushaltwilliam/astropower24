"""Encryption at rest for the most sensitive data (ID documents, admin 2FA secrets),
and the time-based one-time codes (RFC 6238) used for admin two-step sign-in."""
import base64
import hashlib
import hmac
import secrets
import struct
import time

from cryptography.fernet import Fernet, InvalidToken

from .config import settings


def _fernet() -> Fernet:
    key = settings.data_encryption_key.strip()
    if not key:
        # Development only: derive a stable key from the JWT secret. Production must set
        # DATA_ENCRYPTION_KEY explicitly (startup refuses otherwise).
        key = base64.urlsafe_b64encode(hashlib.sha256(("ap24-data:" + settings.jwt_secret).encode()).digest()).decode()
    return Fernet(key)


def encrypt_bytes(data: bytes) -> bytes:
    return _fernet().encrypt(data)


def decrypt_bytes(token: bytes) -> bytes:
    try:
        return _fernet().decrypt(token)
    except InvalidToken as e:
        raise ValueError("Encrypted data could not be read; was DATA_ENCRYPTION_KEY changed?") from e


def encrypt_text(text: str) -> str:
    return encrypt_bytes(text.encode()).decode()


def decrypt_text(token: str) -> str:
    return decrypt_bytes(token.encode()).decode()


# ---- TOTP (Google Authenticator, Microsoft Authenticator, 1Password, ...) ----
TOTP_STEP = 30
TOTP_DIGITS = 6


def new_totp_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def _totp_at(secret: str, step: int) -> str:
    key = base64.b32decode(secret + "=" * (-len(secret) % 8), casefold=True)
    digest = hmac.new(key, struct.pack(">Q", step), "sha1").digest()
    offset = digest[-1] & 0x0F
    code = (struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF) % 10**TOTP_DIGITS
    return f"{code:0{TOTP_DIGITS}d}"


def totp_match(secret: str, code: str, now: float | None = None) -> int | None:
    """Return the matching time step (±1 step for clock drift), or None when the code is wrong."""
    code = "".join(ch for ch in code if ch.isdigit())
    if len(code) != TOTP_DIGITS:
        return None
    current = int((now if now is not None else time.time()) // TOTP_STEP)
    for step in (current, current - 1, current + 1):
        if hmac.compare_digest(_totp_at(secret, step), code):
            return step
    return None


def totp_uri(secret: str, account: str) -> str:
    """otpauth:// link an authenticator app can import (also what a QR code would contain)."""
    from urllib.parse import quote
    return f"otpauth://totp/AstroPower24:{quote(account)}?secret={secret}&issuer=AstroPower24&digits={TOTP_DIGITS}&period={TOTP_STEP}"
