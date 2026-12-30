"""Authentication, password hashing (Argon2id), session cookies, signed URLs, and RBAC (spec §3, §9)."""
from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import time
from datetime import datetime, timedelta, timezone
from typing import Any

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from fastapi import Cookie, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import Settings, get_settings
from .db import new_session
from .models import AuditLog, Job, SessionRow, User, utcnow

SESSION_COOKIE_NAME = "exam2word_session"

_hasher = PasswordHasher(
    time_cost=2,
    memory_cost=65536,
    parallelism=2,
)


def hash_password(plain: str) -> str:
    if not plain or len(plain) < 6:
        raise ValueError("Mật khẩu phải có ít nhất 6 ký tự.")
    return _hasher.hash(plain)


def verify_password(plain: str, password_hash: str) -> bool:
    if not plain or not password_hash:
        return False
    try:
        return _hasher.verify(password_hash, plain)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def create_session(db: Session, user: User, settings: Settings | None = None) -> tuple[str, SessionRow]:
    s = settings or get_settings()
    raw_token = secrets.token_urlsafe(32)
    expires = utcnow() + timedelta(hours=max(1, s.session_hours))
    row = SessionRow(
        user_id=user.id,
        token_hash=hash_token(raw_token),
        expires_at=expires,
    )
    db.add(row)
    user.last_login_at = utcnow()
    db.flush()
    return raw_token, row


def delete_session(db: Session, raw_token: str | None) -> None:
    if not raw_token:
        return
    h = hash_token(raw_token)
    row = db.scalar(select(SessionRow).where(SessionRow.token_hash == h))
    if row is not None:
        db.delete(row)


def sign_file_token(kind: str, target_id: str, expires_ts: int, settings: Settings | None = None) -> str:
    s = settings or get_settings()
    msg = f"{kind}:{target_id}:{expires_ts}".encode("utf-8")
    return hmac.new(s.app_secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def make_signed_file_url(kind: str, target_id: str, ttl_seconds: int, settings: Settings | None = None) -> str:
    exp = int(time.time()) + max(60, ttl_seconds)
    sig = sign_file_token(kind, target_id, exp, settings)
    return f"/api/files/{kind}/{target_id}?exp={exp}&sig={sig}"


def verify_file_token(kind: str, target_id: str, exp: int, sig: str, settings: Settings | None = None) -> bool:
    if exp < int(time.time()):
        return False
    expected = sign_file_token(kind, target_id, exp, settings)
    return hmac.compare_digest(expected, sig or "")


def get_db():
    db = new_session()
    try:
        yield db
    finally:
        db.close()


def api_error(status_code: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"error": {"code": code, "message": message}})


def get_current_user(
    db: Session = Depends(get_db),
    session_token: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
) -> User:
    if not session_token:
        raise api_error(401, "UNAUTHORIZED", "Vui lòng đăng nhập để tiếp tục.")
    h = hash_token(session_token)
    sess = db.scalar(select(SessionRow).where(SessionRow.token_hash == h))
    if sess is None:
        raise api_error(401, "UNAUTHORIZED", "Phiên đăng nhập không hợp lệ hoặc đã đăng xuất.")
    exp = sess.expires_at
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    if exp < utcnow():
        db.delete(sess)
        db.commit()
        raise api_error(401, "SESSION_EXPIRED", "Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.")
    user = db.get(User, sess.user_id)
    if user is None or not user.is_active:
        raise api_error(403, "ACCOUNT_DISABLED", "Tài khoản đã bị khoá hoặc không tồn tại.")
    return user


def require_admin(user: User = Depends(get_current_user)) -> User:
    if user.role != "admin":
        raise api_error(403, "FORBIDDEN", "Chức năng này chỉ dành cho quản trị viên.")
    return user


def require_teacher_or_above(user: User = Depends(get_current_user)) -> User:
    if user.role not in {"teacher", "department_head", "admin"}:
        raise api_error(403, "FORBIDDEN", "Tài khoản không có quyền thực hiện thao tác này.")
    return user


def record_audit(
    db: Session,
    *,
    actor_id: str | None,
    action: str,
    target_type: str | None = None,
    target_id: str | None = None,
    detail: dict[str, Any] | None = None,
) -> None:
    db.add(
        AuditLog(
            actor_id=actor_id,
            action=action,
            target_type=target_type,
            target_id=target_id,
            detail_json=json.dumps(detail or {}, ensure_ascii=False),
        )
    )


def ensure_job_access(
    db: Session,
    job: Job | None,
    user: User,
    *,
    write: bool = False,
    allow_admin_write: bool = False,
    audit_action: str = "admin_view_job",
) -> Job:
    """Enforce server-side RBAC for job access (spec §3, §9).

    - Owner always has read/write access.
    - Shared job: teachers / department_heads in the same department have read-only access.
    - Admin: read access (and write when ``allow_admin_write=True`` e.g. cancel/delete/retry),
      always recording an ``audit_logs`` row when accessing another user's job.
    """
    if job is None:
        raise api_error(404, "JOB_NOT_FOUND", "Không tìm thấy tài liệu.")

    if job.owner_id == user.id:
        return job

    if user.role == "admin":
        if write and not allow_admin_write:
            raise api_error(403, "FORBIDDEN", "Chỉ chủ sở hữu tài liệu mới được sửa nội dung trang.")
        record_audit(
            db,
            actor_id=user.id,
            action=audit_action,
            target_type="job",
            target_id=job.id,
            detail={"owner_id": job.owner_id, "title": job.title},
        )
        db.commit()
        return job

    if (
        not write
        and job.shared_with_department
        and job.department_id
        and user.department_id == job.department_id
    ):
        return job

    raise api_error(403, "FORBIDDEN", "Thầy/cô không có quyền truy cập tài liệu này.")


def is_https_request(request: Request) -> bool:
    proto = request.headers.get("x-forwarded-proto", "").lower()
    return request.url.scheme == "https" or proto == "https"
