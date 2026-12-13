"""Passwords, OTP hashing, JWT sessions, role checks and request throttling."""
import hashlib
import hmac
import ipaddress
import secrets
import threading
import time
from collections import defaultdict, deque
from datetime import timedelta

import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from .config import settings
from .db import get_db
from .models import User, utcnow

_bearer = HTTPBearer(auto_error=False)

PBKDF2_ROUNDS = 310_000


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), PBKDF2_ROUNDS).hex()
    return f"pbkdf2${salt}${digest}"


def verify_password(password: str, stored: str | None) -> bool:
    if not stored or not stored.startswith("pbkdf2$"):
        # Still burn the same CPU time so a missing account can't be told apart by timing.
        hashlib.pbkdf2_hmac("sha256", password.encode(), b"no-such-user", PBKDF2_ROUNDS)
        return False
    _, salt, digest = stored.split("$", 2)
    candidate = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), PBKDF2_ROUNDS).hex()
    return hmac.compare_digest(candidate, digest)


def password_problem(password: str) -> str | None:
    """Admin password policy; returns a message to show, or None when acceptable."""
    if len(password) < settings.admin_password_min_length:
        return f"Use at least {settings.admin_password_min_length} characters"
    if not (any(c.isalpha() for c in password) and any(c.isdigit() for c in password)):
        return "Use both letters and numbers"
    return None


def hash_otp(contact: str, code: str) -> str:
    return hmac.new(settings.jwt_secret.encode(), f"{contact}:{code}".encode(), "sha256").hexdigest()


def create_token(user: User) -> str:
    # "ct" pins the token to this exact account, so a token issued before a
    # database reset can never open a different user that reused the id.
    # "tv" is the account's token version: bumping it signs out every device.
    now = utcnow()
    ttl = timedelta(hours=settings.admin_token_hours) if user.role == "admin" else timedelta(days=settings.jwt_ttl_days)
    payload = {"sub": str(user.id), "role": user.role, "ct": user.phone or user.email,
               "tv": user.token_version, "iat": now, "exp": now + ttl}
    return jwt.encode(payload, settings.jwt_secret, algorithm="HS256")


def user_from_token(token: str, db: Session) -> User | None:
    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=["HS256"])
    except jwt.PyJWTError:
        return None
    try:
        user = db.get(User, int(payload["sub"]))
    except (KeyError, ValueError):
        return None
    if not user or user.is_blocked or user.deleted_at or payload.get("ct") != (user.phone or user.email):
        return None
    if payload.get("tv", 0) != user.token_version:
        return None
    return user


def revoke_all_sessions(user: User) -> None:
    """Invalidate every token issued so far for this account (password change, block, sign-out everywhere)."""
    user.token_version += 1


def current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(_bearer), db: Session = Depends(get_db)
) -> User:
    user = user_from_token(creds.credentials, db) if creds else None
    if not user:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Please sign in again")
    return user


def require_role(*roles: str):
    def dep(request: Request, user: User = Depends(current_user)) -> User:
        if user.role not in roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Not allowed for this account")
        if user.role == "admin":
            check_admin_ip(request)
        return user
    return dep


def require_elevated():
    """An admin who re-confirmed their password (and code) a few minutes ago: for actions that move money,
    change access or reveal identity data. The app answers "reauth_required" with a password prompt."""
    def dep(request: Request, user: User = Depends(require_role("admin"))) -> User:
        if not user.elevated_until or user.elevated_until < utcnow():
            raise HTTPException(status.HTTP_403_FORBIDDEN, "reauth_required")
        return user
    return dep


def check_admin_ip(request: Request) -> None:
    """Refuse admin access from outside ADMIN_ALLOWED_IPS (when it is set)."""
    allowed = [a.strip() for a in settings.admin_allowed_ips.split(",") if a.strip()]
    if not allowed:
        return
    try:
        ip = ipaddress.ip_address(client_ip(request))
        if any(ip in ipaddress.ip_network(a, strict=False) for a in allowed):
            return
    except ValueError:
        pass
    raise HTTPException(status.HTTP_403_FORBIDDEN, "The admin portal can't be used from this network")


# ---- Throttling -------------------------------------------------------------
# Sliding-window counters kept in process memory. That is enough for one API
# process behind nginx; with several workers move the counters to Redis.

def client_ip(request: Request) -> str:
    if settings.trust_proxy:
        forwarded = request.headers.get("x-forwarded-for", "")
        if forwarded:
            return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


class RateLimiter:
    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, key: str, limit: int, window_seconds: int) -> None:
        """Record one hit for `key`; raise 429 when more than `limit` happened in the window."""
        now = time.monotonic()
        with self._lock:
            q = self._hits[key]
            while q and q[0] < now - window_seconds:
                q.popleft()
            if len(q) >= limit:
                raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many attempts. Please wait a few minutes and try again.")
            q.append(now)
            if len(self._hits) > 50_000:  # keep memory bounded under a flood
                for k in [k for k, v in self._hits.items() if not v or v[-1] < now - window_seconds][:10_000]:
                    del self._hits[k]

    def reset(self, key: str) -> None:
        with self._lock:
            self._hits.pop(key, None)


limiter = RateLimiter()
