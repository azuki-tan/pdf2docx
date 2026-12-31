"""Google OAuth2 SSO, Cloudflare Turnstile verification, and auth rate limiting."""
from __future__ import annotations

import hashlib
import hmac
import logging
import re
import secrets
import threading
import time
from collections import defaultdict, deque
from typing import Any
from urllib.parse import urlencode

import httpx
from fastapi import Request
from sqlalchemy.orm import Session

from ..config import Settings, get_settings
from ..models import User
from ..repositories.users import get_user_by_email, get_user_by_google_sub, get_user_by_username
from ..security import api_error, hash_password

logger = logging.getLogger(__name__)

OAUTH_STATE_COOKIE = "exam2word_oauth_state"
GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"
TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"

_rate_lock = threading.Lock()
_rate_buckets: dict[str, deque[float]] = defaultdict(deque)


def get_client_ip(request: Request) -> str:
    cf_ip = (request.headers.get("cf-connecting-ip") or "").strip()
    if cf_ip:
        return cf_ip
    xff = (request.headers.get("x-forwarded-for") or "").strip()
    if xff:
        return xff.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def check_rate_limit(bucket: str, key: str, *, limit: int, window_seconds: int) -> None:
    """In-memory sliding-window rate limiter per worker process."""
    now = time.monotonic()
    cutoff = now - window_seconds
    full_key = f"{bucket}:{key}"
    with _rate_lock:
        q = _rate_buckets[full_key]
        while q and q[0] < cutoff:
            q.popleft()
        if len(q) >= limit:
            raise api_error(
                429,
                "RATE_LIMITED",
                "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.",
            )
        q.append(now)


def verify_turnstile(
    token: str | None,
    remote_ip: str | None = None,
    settings: Settings | None = None,
) -> None:
    """Verify a Cloudflare Turnstile token if Turnstile is configured."""
    s = settings or get_settings()
    if not s.turnstile_enabled():
        return
    clean_token = (token or "").strip()
    if not clean_token:
        raise api_error(
            400,
            "TURNSTILE_REQUIRED",
            "Vui lòng hoàn thành xác minh bảo mật trước khi tiếp tục.",
        )

    payload: dict[str, str] = {
        "secret": s.turnstile_secret_key,
        "response": clean_token,
    }
    if remote_ip and remote_ip != "unknown":
        payload["remoteip"] = remote_ip

    try:
        resp = httpx.post(TURNSTILE_VERIFY_URL, data=payload, timeout=10.0)
        resp.raise_for_status()
        data = resp.json()
    except Exception as exc:
        logger.warning("Cloudflare Turnstile verification request failed: %s", exc)
        raise api_error(
            502,
            "TURNSTILE_UNAVAILABLE",
            "Không thể kết nối máy chủ xác minh bảo mật. Vui lòng thử lại.",
        )

    if not data.get("success"):
        logger.info("Cloudflare Turnstile rejected token: %s", data.get("error-codes"))
        raise api_error(
            400,
            "TURNSTILE_FAILED",
            "Xác minh bảo mật không hợp lệ hoặc đã hết hạn. Vui lòng tải lại và thử lại.",
        )


def make_oauth_state(settings: Settings | None = None) -> str:
    s = settings or get_settings()
    nonce = secrets.token_urlsafe(24)
    ts = str(int(time.time()))
    msg = f"{nonce}.{ts}".encode("utf-8")
    sig = hmac.new(s.app_secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()
    return f"{nonce}.{ts}.{sig}"


def verify_oauth_state(
    state: str | None,
    cookie_state: str | None,
    settings: Settings | None = None,
    *,
    max_age_seconds: int = 600,
) -> bool:
    if not state or not cookie_state or not hmac.compare_digest(state, cookie_state):
        return False
    parts = state.split(".")
    if len(parts) != 3:
        return False
    nonce, ts_str, sig = parts
    try:
        ts = int(ts_str)
    except ValueError:
        return False
    if abs(int(time.time()) - ts) > max_age_seconds:
        return False
    s = settings or get_settings()
    expected = hmac.new(s.app_secret.encode("utf-8"), f"{nonce}.{ts_str}".encode("utf-8"), hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, sig)


def build_google_auth_url(settings: Settings, redirect_uri: str, state: str) -> str:
    params = {
        "client_id": settings.google_client_id,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "access_type": "online",
        "prompt": "select_account",
    }
    return f"{GOOGLE_AUTH_URL}?{urlencode(params)}"


def exchange_google_code(code: str, redirect_uri: str, settings: Settings) -> dict[str, Any]:
    try:
        token_resp = httpx.post(
            GOOGLE_TOKEN_URL,
            data={
                "code": code,
                "client_id": settings.google_client_id,
                "client_secret": settings.google_client_secret,
                "redirect_uri": redirect_uri,
                "grant_type": "authorization_code",
            },
            timeout=15.0,
        )
        token_resp.raise_for_status()
        token_data = token_resp.json()
        access_token = token_data.get("access_token")
        if not access_token:
            raise ValueError("Missing access_token in Google OAuth response")

        info_resp = httpx.get(
            GOOGLE_USERINFO_URL,
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=15.0,
        )
        info_resp.raise_for_status()
        info = info_resp.json()
        if not info.get("sub") or not info.get("email"):
            raise ValueError("Google userinfo missing sub or email")
        return info
    except Exception as exc:
        logger.warning("Google OAuth exchange failed: %s", exc)
        raise api_error(401, "GOOGLE_AUTH_FAILED", "Đăng nhập bằng Google không thành công. Vui lòng thử lại.")


def _unique_username_from_email(db: Session, email: str) -> str:
    local = email.split("@", 1)[0].lower()
    base = re.sub(r"[^a-z0-9._-]", "", local)[:40] or "user"
    if len(base) < 3:
        base = f"{base}user"
    candidate = base
    suffix = 1
    while get_user_by_username(db, candidate) is not None:
        suffix += 1
        candidate = f"{base[:34]}{suffix}"
    return candidate


def find_or_create_google_user(db: Session, google_info: dict[str, Any]) -> tuple[User, bool]:
    """Find an existing user by google_sub or email, or auto-register a teacher account."""
    sub = str(google_info["sub"]).strip()
    email = str(google_info["email"]).strip().lower()
    name = str(google_info.get("name") or "").strip()
    picture = str(google_info.get("picture") or "").strip() or None

    user = get_user_by_google_sub(db, sub)
    if user is not None:
        if not user.email:
            user.email = email
        if picture and not user.avatar_url:
            user.avatar_url = picture
        return user, False

    user = get_user_by_email(db, email)
    if user is not None:
        user.google_sub = sub
        if picture:
            user.avatar_url = picture
        if name and not user.full_name:
            user.full_name = name
        return user, False

    # Auto-register new teacher account
    username = _unique_username_from_email(db, email)
    user = User(
        username=username,
        email=email,
        google_sub=sub,
        avatar_url=picture,
        password_hash=hash_password(secrets.token_urlsafe(32)),
        full_name=name or username,
        role="teacher",
        is_active=True,
        must_change_password=False,
    )
    db.add(user)
    db.flush()
    return user, True
