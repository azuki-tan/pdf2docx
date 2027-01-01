"""FastAPI application: REST API + static frontend serving (spec §4.1, §9, §13)."""
from __future__ import annotations

import json
import logging
import os
import re
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any
from urllib.parse import quote

from alembic import command as alembic_command
from alembic.config import Config as AlembicConfig
from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from sqlalchemy import delete as sa_delete, func, select
from sqlalchemy.orm import Session

from .config import Settings, get_settings
from .db import new_session
from .logging_config import setup_logging
from .models import (
    AICall,
    Asset,
    AuditLog,
    Job,
    Page,
    PaymentOrder,
    SepayWebhookLog,
    SessionRow,
    User,
    WalletTransaction,
)
from .pipeline.job_verifier import get_job_review_report
from .repositories.jobs import (
    get_job_pages,
    get_latest_ir,
    get_page_by_index,
    list_jobs_for_user,
    list_page_assets,
)
from .repositories.tasks import enqueue_task
from .repositories.users import (
    get_all_settings,
    get_setting,
    get_user_by_email,
    get_user_by_identifier,
    get_user_by_username,
    list_audit_logs,
    list_users,
    set_setting,
)
from .schemas import PageIR
from .services.auth_providers import (
    OAUTH_STATE_COOKIE,
    build_google_auth_url,
    check_rate_limit,
    exchange_google_code,
    find_or_create_google_user,
    get_client_ip,
    make_oauth_state,
    verify_oauth_state,
    verify_turnstile,
)
from .services.billing import (
    DEFAULT_PRICES,
    PRICE_LABELS,
    create_topup_order,
    credit_wallet,
    debit_wallet,
    get_ai_models_admin_view,
    get_effective_settings,
    get_sepay_config,
    get_service_prices,
    mark_order_paid,
    process_sepay_webhook,
    save_ai_models_config,
    save_sepay_config,
    save_service_prices,
)
from .security import (
    SESSION_COOKIE_NAME,
    api_error,
    create_session,
    delete_session,
    ensure_job_access,
    get_current_user,
    get_db,
    hash_password,
    is_https_request,
    make_signed_file_url,
    record_audit,
    require_admin,
    require_teacher_or_above,
    verify_file_token,
    verify_password,
)
from .services.editor import (
    decide_block_figure,
    recrop_block_figure,
    redraw_block_figure,
    reread_block,
    save_teacher_ir,
)
from .services.export_docx import export_docx, safe_download_name
from .services.jobs import cancel_job, create_job_from_uploads, delete_job, retry_page
from .services.storage import allocate_path, ensure_data_dirs, safe_resolve

logger = logging.getLogger(__name__)


def run_migrations(settings: Settings | None = None) -> None:
    s = settings or get_settings()
    ensure_data_dirs(s)
    backend_dir = Path(__file__).resolve().parents[1]
    ini_path = backend_dir / "alembic.ini"
    cfg = AlembicConfig(str(ini_path))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    cfg.set_main_option("sqlalchemy.url", s.sqlalchemy_url())
    alembic_command.upgrade(cfg, "head")


def _bootstrap_first_admin(settings: Settings) -> None:
    if not (settings.admin_password or "").strip():
        return
    if len(settings.admin_password) < 6:
        logger.warning("ADMIN_PASSWORD in .env is shorter than 6 chars; skipping auto-create.")
        return
    db = new_session(settings)
    try:
        user_count = int(db.scalar(select(func.count(User.id))) or 0)
        if user_count == 0:
            db.add(
                User(
                    username=(settings.admin_username or "admin").strip().lower(),
                    password_hash=hash_password(settings.admin_password),
                    full_name="Quản trị hệ thống",
                    role="admin",
                    is_active=True,
                )
            )
            db.commit()
            logger.info("Bootstrapped initial admin user '%s'", settings.admin_username)
    finally:
        db.close()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    setup_logging()
    settings = get_settings()
    if os.environ.get("SKIP_STARTUP_MIGRATIONS") != "1":
        run_migrations(settings)
        _bootstrap_first_admin(settings)
    yield


app = FastAPI(
    title="Chuyển đề sang Word",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    lifespan=lifespan,
)


# ---------------------------------------------------------------------------
# Error handlers (spec §9: always {"error": {"code": ..., "message": ...}})
# ---------------------------------------------------------------------------
@app.exception_handler(HTTPException)
async def http_exception_handler(_request: Request, exc: HTTPException):
    if isinstance(exc.detail, dict) and "error" in exc.detail:
        return JSONResponse(status_code=exc.status_code, content=exc.detail)
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": {"code": f"HTTP_{exc.status_code}", "message": str(exc.detail)}},
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_request: Request, _exc: RequestValidationError):
    return JSONResponse(
        status_code=422,
        content={
            "error": {
                "code": "VALIDATION_ERROR",
                "message": "Dữ liệu gửi lên chưa đúng định dạng yêu cầu.",
            }
        },
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, _exc: Exception):
    logger.exception("Unhandled API exception")
    return JSONResponse(
        status_code=500,
        content={
            "error": {
                "code": "INTERNAL_ERROR",
                "message": "Hệ thống gặp sự cố nội bộ. Vui lòng thử lại hoặc báo quản trị viên.",
            }
        },
    )


# ---------------------------------------------------------------------------
# Request schemas
# ---------------------------------------------------------------------------
class LoginBody(BaseModel):
    username: str = Field(min_length=1, max_length=255)
    password: str = Field(min_length=1, max_length=256)
    turnstile_token: str | None = None


class RegisterBody(BaseModel):
    full_name: str = Field(min_length=2, max_length=255)
    email: str = Field(min_length=5, max_length=255)
    username: str | None = Field(default=None, max_length=128)
    password: str = Field(min_length=6, max_length=256)
    turnstile_token: str | None = None


class ChangePasswordBody(BaseModel):
    current_password: str = Field(min_length=1)
    new_password: str = Field(min_length=6, max_length=256)


class ExportBody(BaseModel):
    formula: str = Field(pattern="^(omml|mathtype)$")


class FigureDecisionBody(BaseModel):
    decision: str = Field(pattern="^(keep_original|use_redraw)$")


class RecropBody(BaseModel):
    bbox: list[float] = Field(min_length=4, max_length=4)


class ShareJobBody(BaseModel):
    shared_with_department: bool


class AdminCreateUserBody(BaseModel):
    username: str = Field(min_length=2, max_length=128)
    email: str | None = Field(default=None, max_length=255)
    full_name: str = Field(default="", max_length=255)
    password: str = Field(min_length=6, max_length=256)
    role: str = Field(default="teacher", pattern="^(teacher|admin)$")
    initial_balance_vnd: int = Field(default=0, ge=0, le=1_000_000_000)


class AdminUpdateUserBody(BaseModel):
    full_name: str | None = None
    email: str | None = Field(default=None, max_length=255)
    role: str | None = Field(default=None, pattern="^(teacher|admin)$")
    is_active: bool | None = None
    new_password: str | None = Field(default=None, min_length=6, max_length=256)


class AdminAdjustBalanceBody(BaseModel):
    amount_vnd: int
    note: str = Field(default="", max_length=300)


class UpdateProfileBody(BaseModel):
    full_name: str = Field(min_length=1, max_length=255)


class TopupOrderBody(BaseModel):
    amount_vnd: int = Field(ge=1000, le=100_000_000)


class PricingUpdateBody(BaseModel):
    prices: dict[str, int]


class AIModelsUpdateBody(BaseModel):
    ai_base_url: str | None = None
    ai_api_key: str | None = None
    models: dict[str, str] | None = None


class AIModelTestBody(BaseModel):
    model: str = Field(min_length=1, max_length=200)


class SepayConfigUpdateBody(BaseModel):
    enabled: bool | None = None
    bank_code: str | None = None
    account_number: str | None = None
    account_name: str | None = None
    transfer_prefix: str | None = None
    api_key: str | None = None


class SepayTestWebhookBody(BaseModel):
    order_code: str = Field(min_length=3, max_length=64)
    amount_vnd: int | None = None


class SettingsUpdateBody(BaseModel):
    announcement: str | None = None
    max_active_jobs_per_user: int | None = Field(default=None, ge=1, le=50)
    original_ttl_hours: int | None = Field(default=None, ge=1, le=720)
    output_ttl_days: int | None = Field(default=None, ge=1, le=365)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _serialize_user(user: User, dept_name: str | None = None) -> dict[str, Any]:
    return {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "avatar_url": user.avatar_url,
        "has_google": bool(user.google_sub),
        "full_name": user.full_name or user.username,
        "role": user.role,
        "balance_vnd": int(user.balance_vnd or 0),
        "department_id": user.department_id,
        "department_name": dept_name,
        "is_active": user.is_active,
        "must_change_password": user.must_change_password,
        "last_login_at": user.last_login_at.isoformat() if user.last_login_at else None,
        "created_at": user.created_at.isoformat() if user.created_at else None,
    }


def _serialize_order(o: PaymentOrder, user_map: dict[str, User] | None = None) -> dict[str, Any]:
    u = user_map.get(o.user_id) if user_map else None
    return {
        "id": o.id,
        "user_id": o.user_id,
        "user_name": (u.full_name or u.username) if u else None,
        "user_email": (u.email or u.username) if u else None,
        "order_code": o.order_code,
        "amount_vnd": int(o.amount_vnd or 0),
        "paid_amount_vnd": int(o.paid_amount_vnd) if o.paid_amount_vnd is not None else None,
        "method": o.method,
        "status": o.status,
        "bank_code": o.bank_code,
        "account_number": o.account_number,
        "account_name": o.account_name,
        "qr_url": o.qr_url,
        "sepay_tx_id": o.sepay_tx_id,
        "note": o.note,
        "paid_at": o.paid_at.isoformat() if o.paid_at else None,
        "expires_at": o.expires_at.isoformat() if o.expires_at else None,
        "created_at": o.created_at.isoformat() if o.created_at else None,
    }


def _serialize_wallet_tx(tx: WalletTransaction, user_map: dict[str, User] | None = None) -> dict[str, Any]:
    u = user_map.get(tx.user_id) if user_map else None
    return {
        "id": tx.id,
        "user_id": tx.user_id,
        "user_name": (u.full_name or u.username) if u else None,
        "user_email": (u.email or u.username) if u else None,
        "kind": tx.kind,
        "service_code": tx.service_code,
        "amount_vnd": int(tx.amount_vnd or 0),
        "balance_after": int(tx.balance_after or 0),
        "ref_type": tx.ref_type,
        "ref_id": tx.ref_id,
        "description": tx.description,
        "created_at": tx.created_at.isoformat() if tx.created_at else None,
    }


def _serialize_job(job: Job, owner_name: str | None = None) -> dict[str, Any]:
    progress_pct = 0
    if job.total_pages > 0:
        progress_pct = int(round((job.done_pages / job.total_pages) * 100))
    return {
        "id": job.id,
        "owner_id": job.owner_id,
        "owner_name": owner_name,
        "department_id": job.department_id,
        "title": job.title,
        "mode": job.mode,
        "status": job.status,
        "total_pages": job.total_pages,
        "done_pages": job.done_pages,
        "progress_pct": progress_pct,
        "review_count": job.review_count,
        "shared_with_department": job.shared_with_department,
        "error_message": job.error_message,
        "original_expires_at": job.original_expires_at.isoformat() if job.original_expires_at else None,
        "output_expires_at": job.output_expires_at.isoformat() if job.output_expires_at else None,
        "created_at": job.created_at.isoformat() if job.created_at else None,
        "updated_at": job.updated_at.isoformat() if job.updated_at else None,
    }


# ---------------------------------------------------------------------------
# Health & Public info
# ---------------------------------------------------------------------------
@app.get("/healthz")
def healthz():
    return {"status": "ok"}


@app.get("/api/system/public")
def system_public(db: Session = Depends(get_db)):
    s = get_settings()
    prices = get_service_prices(db)
    sepay = get_sepay_config(db)
    return {
        "app_name": s.app_name,
        "announcement": get_setting(db, "announcement", ""),
        "max_file_mb": s.max_file_mb,
        "max_pages_per_job": s.max_pages_per_job,
        "allow_registration": s.allow_registration,
        "google_sso_enabled": s.google_sso_enabled(),
        "turnstile_site_key": s.turnstile_site_key if s.turnstile_enabled() else "",
        "prices": prices,
        "price_labels": PRICE_LABELS,
        "sepay_enabled": sepay["enabled"] and bool(sepay["bank_code"] and sepay["account_number"]),
    }


def _set_session_cookie(response: Response, raw_token: str, request: Request, settings: Settings) -> None:
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=raw_token,
        httponly=True,
        samesite="lax",
        secure=is_https_request(request),
        max_age=settings.session_hours * 3600,
        path="/",
    )


# ---------------------------------------------------------------------------
# Auth
# ---------------------------------------------------------------------------
@app.post("/api/auth/login")
def login(body: LoginBody, request: Request, response: Response, db: Session = Depends(get_db)):
    settings = get_settings()
    client_ip = get_client_ip(request)
    check_rate_limit("login", client_ip, limit=30, window_seconds=300)
    verify_turnstile(body.turnstile_token, client_ip, settings)

    user = get_user_by_identifier(db, body.username)
    if user is None or not verify_password(body.password, user.password_hash):
        raise api_error(401, "INVALID_CREDENTIALS", "Tên đăng nhập/email hoặc mật khẩu không đúng.")
    if not user.is_active:
        raise api_error(403, "ACCOUNT_DISABLED", "Tài khoản này đã bị khoá. Vui lòng liên hệ quản trị viên.")

    raw_token, _sess = create_session(db, user, settings)
    record_audit(db, actor_id=user.id, action="login", target_type="user", target_id=user.id, detail={"username": user.username})
    db.commit()

    _set_session_cookie(response, raw_token, request, settings)
    return {"user": _serialize_user(user)}


@app.post("/api/auth/register", status_code=201)
def register(body: RegisterBody, request: Request, response: Response, db: Session = Depends(get_db)):
    settings = get_settings()
    if not settings.allow_registration:
        raise api_error(403, "REGISTRATION_DISABLED", "Hệ thống hiện không mở đăng ký tài khoản mới.")

    client_ip = get_client_ip(request)
    check_rate_limit("register", client_ip, limit=15, window_seconds=900)
    verify_turnstile(body.turnstile_token, client_ip, settings)

    email = body.email.strip().lower()
    if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
        raise api_error(400, "INVALID_EMAIL", "Địa chỉ email không hợp lệ.")

    if get_user_by_email(db, email) is not None:
        raise api_error(409, "EMAIL_EXISTS", "Email này đã được đăng ký. Vui lòng đăng nhập hoặc dùng Google SSO.")

    raw_username = (body.username or "").strip().lower()
    if raw_username:
        if not re.match(r"^[a-z0-9._-]{3,64}$", raw_username):
            raise api_error(
                400,
                "INVALID_USERNAME",
                "Tên đăng nhập phải từ 3–64 ký tự (chỉ gồm chữ thường, số, dấu chấm, gạch dưới, gạch nối).",
            )
        if get_user_by_username(db, raw_username) is not None:
            raise api_error(409, "USERNAME_EXISTS", "Tên đăng nhập này đã có người sử dụng.")
        username = raw_username
    else:
        local = re.sub(r"[^a-z0-9._-]", "", email.split("@", 1)[0])[:40] or "user"
        if len(local) < 3:
            local = f"{local}user"
        username = local
        suffix = 1
        while get_user_by_username(db, username) is not None:
            suffix += 1
            username = f"{local[:34]}{suffix}"

    user = User(
        username=username,
        email=email,
        password_hash=hash_password(body.password),
        full_name=body.full_name.strip(),
        role="teacher",
        is_active=True,
        must_change_password=False,
    )
    db.add(user)
    db.flush()

    bonus = get_service_prices(db).get("signup_bonus_vnd", 0)
    if bonus > 0:
        credit_wallet(
            db,
            user.id,
            bonus,
            kind="signup_bonus",
            service_code="signup_bonus",
            description="Quà tặng trải nghiệm khi đăng ký tài khoản mới",
        )

    raw_token, _sess = create_session(db, user, settings)
    record_audit(
        db,
        actor_id=user.id,
        action="register",
        target_type="user",
        target_id=user.id,
        detail={"username": user.username, "email": email},
    )
    db.commit()

    _set_session_cookie(response, raw_token, request, settings)
    return {"user": _serialize_user(user)}


@app.get("/api/auth/google/login")
def google_login(request: Request):
    settings = get_settings()
    if not settings.google_sso_enabled():
        raise api_error(404, "GOOGLE_SSO_DISABLED", "Đăng nhập Google chưa được cấu hình.")

    scheme = "https" if is_https_request(request) else request.url.scheme
    host = request.headers.get("host") or request.url.netloc
    redirect_uri = settings.effective_google_redirect_uri(f"{scheme}://{host}")
    state = make_oauth_state(settings)
    url = build_google_auth_url(settings, redirect_uri, state)

    resp = RedirectResponse(url=url, status_code=302)
    resp.set_cookie(
        key=OAUTH_STATE_COOKIE,
        value=state,
        httponly=True,
        samesite="lax",
        secure=is_https_request(request),
        max_age=600,
        path="/",
    )
    return resp


@app.get("/api/auth/callback/google")
def google_callback(
    request: Request,
    code: str | None = Query(default=None),
    state: str | None = Query(default=None),
    error: str | None = Query(default=None),
    db: Session = Depends(get_db),
):
    settings = get_settings()

    def _error_redirect(msg: str) -> RedirectResponse:
        r = RedirectResponse(url=f"/?auth_error={quote(msg)}", status_code=302)
        r.delete_cookie(OAUTH_STATE_COOKIE, path="/")
        return r

    if not settings.google_sso_enabled():
        return _error_redirect("Đăng nhập Google chưa được cấu hình.")
    if error:
        return _error_redirect("Bạn đã huỷ đăng nhập Google hoặc quyền truy cập bị từ chối.")
    if not code or not state:
        return _error_redirect("Thiếu mã xác thực từ Google. Vui lòng thử lại.")

    cookie_state = request.cookies.get(OAUTH_STATE_COOKIE)
    if not verify_oauth_state(state, cookie_state, settings):
        return _error_redirect("Phiên đăng nhập Google không hợp lệ hoặc đã hết hạn. Vui lòng thử lại.")

    scheme = "https" if is_https_request(request) else request.url.scheme
    host = request.headers.get("host") or request.url.netloc
    redirect_uri = settings.effective_google_redirect_uri(f"{scheme}://{host}")

    try:
        google_info = exchange_google_code(code, redirect_uri, settings)
    except HTTPException as exc:
        msg = exc.detail["error"]["message"] if isinstance(exc.detail, dict) and "error" in exc.detail else "Đăng nhập Google thất bại."
        return _error_redirect(msg)

    user, created = find_or_create_google_user(db, google_info)
    if not user.is_active:
        db.rollback()
        return _error_redirect("Tài khoản này đã bị khoá. Vui lòng liên hệ quản trị viên.")

    if created:
        bonus = get_service_prices(db).get("signup_bonus_vnd", 0)
        if bonus > 0:
            credit_wallet(
                db,
                user.id,
                bonus,
                kind="signup_bonus",
                service_code="signup_bonus",
                description="Quà tặng trải nghiệm khi đăng ký bằng Google",
            )

    raw_token, _sess = create_session(db, user, settings)
    record_audit(
        db,
        actor_id=user.id,
        action="register_google" if created else "login_google",
        target_type="user",
        target_id=user.id,
        detail={"username": user.username, "email": user.email},
    )
    db.commit()

    resp = RedirectResponse(url="/", status_code=302)
    resp.delete_cookie(OAUTH_STATE_COOKIE, path="/")
    _set_session_cookie(resp, raw_token, request, settings)
    return resp


@app.post("/api/auth/logout")
def logout(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    raw_token = request.cookies.get(SESSION_COOKIE_NAME)
    delete_session(db, raw_token)
    record_audit(db, actor_id=user.id, action="logout", target_type="user", target_id=user.id, detail={"username": user.username})
    db.commit()
    response.delete_cookie(SESSION_COOKIE_NAME, path="/")
    return {"ok": True}


@app.get("/api/me")
def get_me(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    s = get_settings()
    out: dict[str, Any] = {
        "user": _serialize_user(user),
        "announcement": get_setting(db, "announcement", ""),
    }
    if user.role == "admin":
        out["config_warnings"] = s.config_warnings()
    return out


@app.post("/api/me/password")
def change_own_password(
    body: ChangePasswordBody,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not verify_password(body.current_password, user.password_hash):
        raise api_error(400, "WRONG_PASSWORD", "Mật khẩu hiện tại không đúng.")
    user.password_hash = hash_password(body.new_password)
    user.must_change_password = False
    record_audit(db, actor_id=user.id, action="change_password", target_type="user", target_id=user.id)
    db.commit()
    return {"ok": True}


@app.patch("/api/me/profile")
def update_own_profile(
    body: UpdateProfileBody,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user.full_name = body.full_name.strip()
    record_audit(db, actor_id=user.id, action="update_profile", target_type="user", target_id=user.id)
    db.commit()
    return {"user": _serialize_user(user)}


@app.get("/api/me/sessions")
def get_own_sessions(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    active_sessions = db.scalars(
        select(SessionRow)
        .where(SessionRow.user_id == user.id)
        .order_by(SessionRow.created_at.desc())
        .limit(20)
    ).all()
    recent_logins = db.scalars(
        select(AuditLog)
        .where(
            AuditLog.actor_id == user.id,
            AuditLog.action.in_(["login", "login_google", "register", "register_google", "logout"]),
        )
        .order_by(AuditLog.created_at.desc())
        .limit(20)
    ).all()
    return {
        "active_sessions_count": len(active_sessions),
        "sessions": [
            {
                "id": sr.id,
                "created_at": sr.created_at.isoformat() if sr.created_at else None,
                "expires_at": sr.expires_at.isoformat() if sr.expires_at else None,
            }
            for sr in active_sessions
        ],
        "login_history": [
            {
                "id": lg.id,
                "action": lg.action,
                "created_at": lg.created_at.isoformat() if lg.created_at else None,
            }
            for lg in recent_logins
        ],
    }


@app.post("/api/me/logout-all")
def logout_all_devices(
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    db.execute(sa_delete(SessionRow).where(SessionRow.user_id == user.id))
    record_audit(db, actor_id=user.id, action="logout_all", target_type="user", target_id=user.id)
    db.commit()
    response.delete_cookie(SESSION_COOKIE_NAME, path="/")
    return {"ok": True}


# ---------------------------------------------------------------------------
# User Billing, Top-up (QR Code / SePay) & Transaction History
# ---------------------------------------------------------------------------
@app.get("/api/billing/overview")
def billing_overview(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    prices = get_service_prices(db)
    sepay = get_sepay_config(db)
    orders = db.scalars(
        select(PaymentOrder)
        .where(PaymentOrder.user_id == user.id)
        .order_by(PaymentOrder.created_at.desc())
        .limit(50)
    ).all()
    txs = db.scalars(
        select(WalletTransaction)
        .where(WalletTransaction.user_id == user.id)
        .order_by(WalletTransaction.created_at.desc())
        .limit(100)
    ).all()
    return {
        "balance_vnd": int(user.balance_vnd or 0),
        "prices": prices,
        "price_labels": PRICE_LABELS,
        "sepay": {
            "enabled": sepay["enabled"],
            "configured": bool(sepay["bank_code"] and sepay["account_number"]),
            "bank_code": sepay["bank_code"],
            "account_number": sepay["account_number"],
            "account_name": sepay["account_name"],
            "transfer_prefix": sepay["transfer_prefix"],
        },
        "orders": [_serialize_order(o) for o in orders],
        "transactions": [_serialize_wallet_tx(t) for t in txs],
    }


@app.post("/api/billing/topup", status_code=201)
def billing_create_topup(
    body: TopupOrderBody,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    order = create_topup_order(db, user, body.amount_vnd)
    record_audit(
        db,
        actor_id=user.id,
        action="create_topup_order",
        target_type="payment_order",
        target_id=order.id,
        detail={"order_code": order.order_code, "amount_vnd": order.amount_vnd},
    )
    db.commit()
    return {"order": _serialize_order(order)}


@app.get("/api/billing/orders/{order_id}")
def billing_get_order(
    order_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    order = db.get(PaymentOrder, order_id)
    if order is None or (order.user_id != user.id and user.role != "admin"):
        raise api_error(404, "ORDER_NOT_FOUND", "Không tìm thấy đơn nạp tiền.")
    db.refresh(user)
    return {
        "order": _serialize_order(order),
        "balance_vnd": int(user.balance_vnd or 0),
    }


@app.post("/api/billing/orders/{order_id}/cancel")
def billing_cancel_order(
    order_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    order = db.get(PaymentOrder, order_id)
    if order is None or (order.user_id != user.id and user.role != "admin"):
        raise api_error(404, "ORDER_NOT_FOUND", "Không tìm thấy đơn nạp tiền.")
    if order.status != "pending":
        raise api_error(400, "INVALID_ORDER_STATUS", "Chỉ có thể huỷ đơn đang chờ thanh toán.")
    order.status = "cancelled"
    db.commit()
    return {"order": _serialize_order(order)}


# ---------------------------------------------------------------------------
# SePay Webhook / IPN (Public endpoint verified by SePay API Key)
# ---------------------------------------------------------------------------
@app.post("/api/payments/sepay/webhook")
@app.post("/api/payments/sepay/ipn")
async def sepay_webhook_endpoint(request: Request, db: Session = Depends(get_db)):
    try:
        payload = await request.json()
    except Exception:
        raise api_error(400, "INVALID_JSON", "Payload webhook không phải JSON hợp lệ.")
    if not isinstance(payload, dict):
        raise api_error(400, "INVALID_JSON", "Payload webhook phải là JSON object.")

    return process_sepay_webhook(
        db,
        payload,
        auth_header=request.headers.get("authorization"),
        alt_api_key=request.headers.get("x-sepay-api-key") or request.headers.get("apikey"),
    )


# ---------------------------------------------------------------------------
# Jobs
# ---------------------------------------------------------------------------
@app.post("/api/jobs")
async def create_job(
    files: list[UploadFile] = File(...),
    mode: str = Form("auto"),
    title: str = Form(""),
    shared_with_department: bool = Form(False),
    user: User = Depends(require_teacher_or_above),
    db: Session = Depends(get_db),
):
    job = await create_job_from_uploads(
        db,
        user=user,
        files=files,
        mode=mode,
        title=title,
        shared_with_department=shared_with_department,
    )
    record_audit(
        db,
        actor_id=user.id,
        action="create_job",
        target_type="job",
        target_id=job.id,
        detail={"title": job.title, "mode": job.mode, "total_pages": job.total_pages},
    )
    db.commit()
    return {"job": _serialize_job(job, user.full_name or user.username)}


@app.get("/api/jobs")
def list_jobs(
    scope: str = Query("mine"),
    status: str | None = Query(None),
    q: str | None = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows, total = list_jobs_for_user(
        db, user, scope=scope, status=status, q=q, page=page, page_size=page_size
    )
    owner_ids = {j.owner_id for j in rows}
    owners = (
        {u.id: (u.full_name or u.username) for u in db.scalars(select(User).where(User.id.in_(owner_ids))).all()}
        if owner_ids
        else {}
    )
    return {
        "items": [_serialize_job(j, owners.get(j.owner_id)) for j in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@app.get("/api/jobs/{job_id}")
def get_job_detail(
    job_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    job = ensure_job_access(db, db.get(Job, job_id), user, write=False, audit_action="admin_view_job")
    owner = db.get(User, job.owner_id)
    pages = get_job_pages(db, job.id)
    return {
        "job": _serialize_job(job, (owner.full_name or owner.username) if owner else None),
        "review_report": get_job_review_report(db, job.id),
        "pages": [
            {
                "id": p.id,
                "page_index": p.page_index,
                "width": p.width,
                "height": p.height,
                "status": p.status,
                "review_count": p.review_count,
                "error_message": p.error_message,
            }
            for p in pages
        ],
    }


@app.post("/api/jobs/{job_id}/verify")
def trigger_whole_job_verify(
    job_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    job = ensure_job_access(
        db, db.get(Job, job_id), user, write=True, allow_admin_write=True, audit_action="admin_verify_job"
    )
    enqueue_task(db, kind="verify_job", job_id=job.id, priority=5)
    record_audit(db, actor_id=user.id, action="verify_job", target_type="job", target_id=job.id, detail={"title": job.title})
    db.commit()
    return {"ok": True}


@app.patch("/api/jobs/{job_id}/share")
def update_job_share(
    job_id: str,
    body: ShareJobBody,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    job = ensure_job_access(db, db.get(Job, job_id), user, write=True)
    if body.shared_with_department and not job.department_id:
        raise api_error(400, "NO_DEPARTMENT", "Tài khoản chưa thuộc tổ bộ môn nào để chia sẻ.")
    job.shared_with_department = body.shared_with_department
    db.commit()
    return {"job": _serialize_job(job)}


@app.post("/api/jobs/{job_id}/cancel")
def cancel_job_endpoint(
    job_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    job = ensure_job_access(
        db, db.get(Job, job_id), user, write=True, allow_admin_write=True, audit_action="admin_cancel_job"
    )
    job = cancel_job(db, job)
    record_audit(db, actor_id=user.id, action="cancel_job", target_type="job", target_id=job.id, detail={"title": job.title})
    db.commit()
    return {"job": _serialize_job(job)}


@app.delete("/api/jobs/{job_id}")
def delete_job_endpoint(
    job_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    job = ensure_job_access(
        db, db.get(Job, job_id), user, write=True, allow_admin_write=True, audit_action="admin_delete_job"
    )
    title = job.title
    delete_job(db, job)
    record_audit(db, actor_id=user.id, action="delete_job", target_type="job", target_id=job_id, detail={"title": title})
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------------------
# Pages & Hot-fix Editor
# ---------------------------------------------------------------------------
@app.get("/api/jobs/{job_id}/pages/{page_index}")
def get_page_detail(
    job_id: str,
    page_index: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    job = ensure_job_access(db, db.get(Job, job_id), user, write=False, audit_action="admin_view_page")
    page = get_page_by_index(db, job.id, page_index)
    if page is None:
        raise api_error(404, "PAGE_NOT_FOUND", "Không tìm thấy trang này.")

    s = get_settings()
    ttl = s.page_image_url_hours * 3600
    image_url = make_signed_file_url("page", page.id, ttl, s) if page.image_path else None
    orig_image_url = make_signed_file_url("page_orig", page.id, ttl, s) if page.orig_image_path else None

    latest = get_latest_ir(db, page.id)
    ir_data = json.loads(latest.ir_json) if latest else None

    assets_map: dict[str, dict[str, Any]] = {}
    for a in list_page_assets(db, page.id):
        assets_map[a.id] = {
            "id": a.id,
            "kind": a.kind,
            "approved": a.approved,
            "url": make_signed_file_url("asset", a.id, ttl, s),
            "meta": json.loads(a.meta_json) if a.meta_json else {},
        }

    return {
        "page": {
            "id": page.id,
            "page_index": page.page_index,
            "width": page.width,
            "height": page.height,
            "status": page.status,
            "review_count": page.review_count,
            "error_message": page.error_message,
            "image_url": image_url,
            "orig_image_url": orig_image_url,
            "regions": json.loads(page.regions_json) if page.regions_json else {},
        },
        "ir": ir_data,
        "ir_version": latest.version if latest else 0,
        "assets": assets_map,
        "can_edit": job.owner_id == user.id,
    }


@app.put("/api/jobs/{job_id}/pages/{page_index}/ir")
def put_page_ir(
    job_id: str,
    page_index: int,
    payload: dict[str, Any],
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    job = ensure_job_access(db, db.get(Job, job_id), user, write=True)
    page = get_page_by_index(db, job.id, page_index)
    if page is None:
        raise api_error(404, "PAGE_NOT_FOUND", "Không tìm thấy trang này.")
    ir, version = save_teacher_ir(db, job=job, page=page, ir_payload=payload, user=user)
    return {
        "ir": ir.model_dump(),
        "ir_version": version,
        "review_count": page.review_count,
        "page_status": page.status,
    }


@app.post("/api/jobs/{job_id}/pages/{page_index}/retry")
def retry_page_endpoint(
    job_id: str,
    page_index: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    job = ensure_job_access(
        db, db.get(Job, job_id), user, write=True, allow_admin_write=True, audit_action="admin_retry_page"
    )
    page = get_page_by_index(db, job.id, page_index)
    if page is None:
        raise api_error(404, "PAGE_NOT_FOUND", "Không tìm thấy trang này.")
    page = retry_page(db, job, page)
    record_audit(db, actor_id=user.id, action="retry_page", target_type="page", target_id=page.id, detail={"job_id": job.id, "page_index": page_index})
    db.commit()
    return {"page_id": page.id, "status": page.status}


@app.post("/api/jobs/{job_id}/pages/{page_index}/blocks/{block_id}/reread")
def reread_block_endpoint(
    job_id: str,
    page_index: int,
    block_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    job = ensure_job_access(db, db.get(Job, job_id), user, write=True)
    page = get_page_by_index(db, job.id, page_index)
    if page is None:
        raise api_error(404, "PAGE_NOT_FOUND", "Không tìm thấy trang này.")
    price = get_service_prices(db).get("reread_block", 0)
    if price > 0:
        debit_wallet(
            db,
            user.id,
            price,
            kind="usage",
            service_code="reread_block",
            ref_type="page_block",
            ref_id=f"{page.id}:{block_id}",
            description=f"AI đọc lại khối {block_id} (Trang {page_index + 1} — {job.title})",
        )
        db.commit()
    eff_s = get_effective_settings(db)
    return reread_block(db, job=job, page=page, block_id=block_id, settings=eff_s)


@app.post("/api/jobs/{job_id}/pages/{page_index}/blocks/{block_id}/recrop")
def recrop_figure_endpoint(
    job_id: str,
    page_index: int,
    block_id: str,
    body: RecropBody,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    job = ensure_job_access(db, db.get(Job, job_id), user, write=True)
    page = get_page_by_index(db, job.id, page_index)
    if page is None:
        raise api_error(404, "PAGE_NOT_FOUND", "Không tìm thấy trang này.")
    s = get_settings()
    asset, ir = recrop_block_figure(
        db, job=job, page=page, block_id=block_id, bbox=body.bbox, user=user, settings=s
    )
    record_audit(db, actor_id=user.id, action="recrop_figure", target_type="page", target_id=page.id, detail={"job_id": job.id, "block_id": block_id})
    db.commit()
    return {
        "asset": {
            "id": asset.id,
            "kind": asset.kind,
            "approved": asset.approved,
            "url": make_signed_file_url("asset", asset.id, s.page_image_url_hours * 3600, s),
            "meta": json.loads(asset.meta_json) if asset.meta_json else {},
        },
        "ir": ir.model_dump(),
    }


@app.post("/api/jobs/{job_id}/pages/{page_index}/blocks/{block_id}/redraw")
def redraw_figure_endpoint(
    job_id: str,
    page_index: int,
    block_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    job = ensure_job_access(db, db.get(Job, job_id), user, write=True)
    page = get_page_by_index(db, job.id, page_index)
    if page is None:
        raise api_error(404, "PAGE_NOT_FOUND", "Không tìm thấy trang này.")
    price = get_service_prices(db).get("redraw_figure", 0)
    if price > 0:
        debit_wallet(
            db,
            user.id,
            price,
            kind="usage",
            service_code="redraw_figure",
            ref_type="page_block",
            ref_id=f"{page.id}:{block_id}",
            description=f"AI vẽ lại hình học {block_id} (Trang {page_index + 1} — {job.title})",
        )
        db.commit()
    s = get_effective_settings(db)
    asset, ir = redraw_block_figure(db, job=job, page=page, block_id=block_id, user=user, settings=s)
    record_audit(db, actor_id=user.id, action="redraw_figure", target_type="page", target_id=page.id, detail={"job_id": job.id, "block_id": block_id})
    db.commit()
    return {
        "asset": {
            "id": asset.id,
            "approved": asset.approved,
            "url": make_signed_file_url("asset", asset.id, s.page_image_url_hours * 3600, s),
        },
        "ir": ir.model_dump(),
    }


@app.post("/api/jobs/{job_id}/pages/{page_index}/blocks/{block_id}/figure-decision")
def figure_decision_endpoint(
    job_id: str,
    page_index: int,
    block_id: str,
    body: FigureDecisionBody,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    job = ensure_job_access(db, db.get(Job, job_id), user, write=True)
    page = get_page_by_index(db, job.id, page_index)
    if page is None:
        raise api_error(404, "PAGE_NOT_FOUND", "Không tìm thấy trang này.")
    ir = decide_block_figure(db, job=job, page=page, block_id=block_id, decision=body.decision, user=user)
    return {"ir": ir.model_dump()}


# ---------------------------------------------------------------------------
# DOCX Export & Signed File Downloads
# ---------------------------------------------------------------------------
@app.post("/api/jobs/{job_id}/export")
def export_job_docx(
    job_id: str,
    body: ExportBody,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    job = ensure_job_access(db, db.get(Job, job_id), user, write=False, audit_action="admin_export_job")
    pages = get_job_pages(db, job.id)
    ir_pages: list[PageIR] = []
    for p in pages:
        latest = get_latest_ir(db, p.id)
        if latest is not None:
            ir_pages.append(PageIR.model_validate_json(latest.ir_json))
    if not ir_pages:
        raise api_error(400, "NO_IR_TO_EXPORT", "Tài liệu chưa có trang nào xử lý xong để xuất Word.")

    s = get_settings()
    asset_rows = db.scalars(select(Asset).where(Asset.job_id == job.id)).all()
    asset_paths = {}
    for a in asset_rows:
        try:
            p = safe_resolve(a.path, s)
            if p.is_file():
                asset_paths[a.id] = p
        except Exception:
            continue

    out_abs, out_rel = allocate_path("outputs", job.id, ".docx", prefix=f"export_{body.formula}_", settings=s)
    result = export_docx(
        ir_pages,
        out_abs,
        standard=body.formula,  # type: ignore[arg-type]
        title=job.title,
        asset_paths=asset_paths,
        verify=True,
        render_backend=s.render_backend,
    )
    download_name = safe_download_name(job.title, body.formula)  # type: ignore[arg-type]
    export_asset = Asset(
        job_id=job.id,
        page_id=None,
        kind="export",
        path=out_rel,
        mime="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        approved=True,
        meta_json=json.dumps(
            {
                "formula": body.formula,
                "download_name": download_name,
                "formula_total": result.formula_total,
                "formula_exported": result.formula_exported,
                "warnings": result.warnings,
            },
            ensure_ascii=False,
        ),
    )
    db.add(export_asset)
    record_audit(
        db,
        actor_id=user.id,
        action="export_docx",
        target_type="job",
        target_id=job.id,
        detail={"title": job.title, "formula": body.formula, "formulas": result.formula_exported},
    )
    db.commit()
    url = make_signed_file_url("export", export_asset.id, s.download_link_minutes * 60, s)
    return {
        "download_url": url,
        "filename": download_name,
        "formula": body.formula,
        "formula_total": result.formula_total,
        "formula_exported": result.formula_exported,
        "warnings": result.warnings,
        "verification": result.verification,
        "needs_review_warning": (
            f"Tài liệu vẫn còn {job.review_count} chỗ cần xem lại." if job.review_count > 0 else None
        ),
    }


@app.get("/api/files/{kind}/{target_id}")
def download_signed_file(
    kind: str,
    target_id: str,
    exp: int = Query(...),
    sig: str = Query(...),
    db: Session = Depends(get_db),
):
    s = get_settings()
    if kind not in {"page", "page_orig", "asset", "export"}:
        raise api_error(404, "NOT_FOUND", "Tệp không tồn tại.")
    if not verify_file_token(kind, target_id, exp, sig, s):
        raise api_error(403, "LINK_EXPIRED", "Đường dẫn tải đã hết hạn hoặc không hợp lệ.")

    if kind in {"page", "page_orig"}:
        page = db.get(Page, target_id)
        if page is None:
            raise api_error(404, "NOT_FOUND", "Không tìm thấy ảnh trang.")
        rel = page.image_path if kind == "page" else page.orig_image_path
        if not rel:
            raise api_error(404, "NOT_FOUND", "Ảnh trang không tồn tại.")
        abs_path = safe_resolve(rel, s)
        if not abs_path.is_file():
            raise api_error(404, "NOT_FOUND", "Ảnh trang đã hết hạn lưu trữ.")
        return FileResponse(abs_path, media_type="image/png")

    asset = db.get(Asset, target_id)
    if asset is None:
        raise api_error(404, "NOT_FOUND", "Không tìm thấy tệp.")
    abs_path = safe_resolve(asset.path, s)
    if not abs_path.is_file():
        raise api_error(404, "NOT_FOUND", "Tệp đã hết hạn lưu trữ.")

    if kind == "export":
        meta = json.loads(asset.meta_json) if asset.meta_json else {}
        filename = meta.get("download_name") or "tai-lieu.docx"
        return FileResponse(abs_path, media_type=asset.mime, filename=filename)
    return FileResponse(abs_path, media_type=asset.mime)


# ---------------------------------------------------------------------------
# Admin API (spec §13)
# ---------------------------------------------------------------------------
@app.get("/api/admin/users")
def admin_list_users(_admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    users = list_users(db)
    return {"items": [_serialize_user(u) for u in users]}


@app.post("/api/admin/users")
def admin_create_user(
    body: AdminCreateUserBody,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    uname = body.username.strip().lower()
    if get_user_by_username(db, uname) is not None:
        raise api_error(409, "USERNAME_EXISTS", f"Tên đăng nhập '{uname}' đã tồn tại.")
    clean_email = (body.email or "").strip().lower() or None
    if clean_email and get_user_by_email(db, clean_email) is not None:
        raise api_error(409, "EMAIL_EXISTS", f"Email '{clean_email}' đã tồn tại.")
    user = User(
        username=uname,
        email=clean_email,
        password_hash=hash_password(body.password),
        full_name=body.full_name.strip() or uname,
        role=body.role,
        department_id=None,
        is_active=True,
        must_change_password=False,
    )
    db.add(user)
    db.flush()
    if body.initial_balance_vnd > 0:
        credit_wallet(
            db,
            user.id,
            body.initial_balance_vnd,
            kind="admin_adjust",
            service_code="admin_init",
            ref_type="admin",
            ref_id=admin.id,
            description=f"Số dư khởi tạo bởi quản trị viên {admin.username}",
        )
    record_audit(
        db,
        actor_id=admin.id,
        action="create_user",
        target_type="user",
        target_id=user.id,
        detail={"username": uname, "email": clean_email, "role": body.role, "initial_balance_vnd": body.initial_balance_vnd},
    )
    db.commit()
    db.refresh(user)
    return {"user": _serialize_user(user)}


@app.patch("/api/admin/users/{user_id}")
def admin_update_user(
    user_id: str,
    body: AdminUpdateUserBody,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    target = db.get(User, user_id)
    if target is None:
        raise api_error(404, "USER_NOT_FOUND", "Không tìm thấy người dùng.")
    changes: dict[str, Any] = {}
    if body.full_name is not None:
        target.full_name = body.full_name.strip()
        changes["full_name"] = target.full_name
    if body.email is not None:
        clean_email = body.email.strip().lower() or None
        if clean_email and clean_email != (target.email or "").lower():
            if get_user_by_email(db, clean_email) is not None:
                raise api_error(409, "EMAIL_EXISTS", f"Email '{clean_email}' đã thuộc về tài khoản khác.")
        target.email = clean_email
        changes["email"] = clean_email
    if body.role is not None:
        target.role = body.role
        changes["role"] = body.role
    if body.is_active is not None:
        if target.id == admin.id and not body.is_active:
            raise api_error(400, "CANNOT_DISABLE_SELF", "Không thể tự khoá tài khoản của chính mình.")
        target.is_active = body.is_active
        changes["is_active"] = body.is_active
    if body.new_password:
        target.password_hash = hash_password(body.new_password)
        target.must_change_password = False
        changes["password_reset"] = True

    record_audit(db, actor_id=admin.id, action="update_user", target_type="user", target_id=target.id, detail=changes)
    db.commit()
    return {"user": _serialize_user(target)}


@app.post("/api/admin/users/{user_id}/adjust-balance")
def admin_adjust_user_balance(
    user_id: str,
    body: AdminAdjustBalanceBody,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    target = db.get(User, user_id)
    if target is None:
        raise api_error(404, "USER_NOT_FOUND", "Không tìm thấy người dùng.")
    if body.amount_vnd == 0:
        raise api_error(400, "INVALID_AMOUNT", "Số tiền điều chỉnh phải khác 0.")
    note = (body.note or "").strip() or "Điều chỉnh số dư bởi quản trị viên"
    if body.amount_vnd > 0:
        tx = credit_wallet(
            db,
            target.id,
            body.amount_vnd,
            kind="admin_adjust",
            service_code="admin_adjust",
            ref_type="admin",
            ref_id=admin.id,
            description=note,
        )
    else:
        tx = debit_wallet(
            db,
            target.id,
            abs(body.amount_vnd),
            kind="admin_adjust",
            service_code="admin_adjust",
            ref_type="admin",
            ref_id=admin.id,
            description=note,
            allow_negative=False,
        )
    record_audit(
        db,
        actor_id=admin.id,
        action="admin_adjust_balance",
        target_type="user",
        target_id=target.id,
        detail={"amount_vnd": body.amount_vnd, "note": note},
    )
    db.commit()
    db.refresh(target)
    return {"user": _serialize_user(target), "transaction": _serialize_wallet_tx(tx) if tx else None}


@app.delete("/api/admin/users/{user_id}")
def admin_delete_user(
    user_id: str,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    target = db.get(User, user_id)
    if target is None:
        raise api_error(404, "USER_NOT_FOUND", "Không tìm thấy người dùng.")
    if target.id == admin.id:
        raise api_error(400, "CANNOT_DELETE_SELF", "Không thể tự xoá tài khoản của chính mình.")
    uname = target.username
    db.delete(target)
    record_audit(db, actor_id=admin.id, action="delete_user", target_type="user", target_id=user_id, detail={"username": uname})
    db.commit()
    return {"ok": True}


@app.get("/api/admin/transactions")
def admin_list_transactions(
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    orders = db.scalars(select(PaymentOrder).order_by(PaymentOrder.created_at.desc()).limit(150)).all()
    txs = db.scalars(select(WalletTransaction).order_by(WalletTransaction.created_at.desc()).limit(250)).all()
    user_ids = {o.user_id for o in orders} | {t.user_id for t in txs}
    users = (
        {u.id: u for u in db.scalars(select(User).where(User.id.in_(user_ids))).all()}
        if user_ids
        else {}
    )
    total_topup = int(
        db.scalar(
            select(func.coalesce(func.sum(WalletTransaction.amount_vnd), 0)).where(
                WalletTransaction.kind == "topup"
            )
        )
        or 0
    )
    total_usage = int(
        abs(
            db.scalar(
                select(func.coalesce(func.sum(WalletTransaction.amount_vnd), 0)).where(
                    WalletTransaction.kind == "usage"
                )
            )
            or 0
        )
    )
    total_balance = int(db.scalar(select(func.coalesce(func.sum(User.balance_vnd), 0))) or 0)
    pending_orders = int(
        db.scalar(select(func.count(PaymentOrder.id)).where(PaymentOrder.status == "pending")) or 0
    )
    return {
        "summary": {
            "total_topup_vnd": total_topup,
            "total_usage_vnd": total_usage,
            "total_user_balance_vnd": total_balance,
            "pending_orders_count": pending_orders,
        },
        "orders": [_serialize_order(o, users) for o in orders],
        "transactions": [_serialize_wallet_tx(t, users) for t in txs],
    }


@app.post("/api/admin/orders/{order_id}/confirm")
def admin_confirm_order(
    order_id: str,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    order, newly_paid = mark_order_paid(
        db,
        order_id,
        note=f"Xác nhận thủ công bởi {admin.username}",
    )
    record_audit(
        db,
        actor_id=admin.id,
        action="admin_confirm_order",
        target_type="payment_order",
        target_id=order.id,
        detail={"order_code": order.order_code, "amount_vnd": order.paid_amount_vnd, "newly_paid": newly_paid},
    )
    db.commit()
    return {"order": _serialize_order(order), "newly_paid": newly_paid}


@app.post("/api/admin/orders/{order_id}/cancel")
def admin_cancel_order(
    order_id: str,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    order = db.get(PaymentOrder, order_id)
    if order is None:
        raise api_error(404, "ORDER_NOT_FOUND", "Không tìm thấy đơn nạp tiền.")
    if order.status != "pending":
        raise api_error(400, "INVALID_ORDER_STATUS", "Chỉ có thể huỷ đơn đang chờ thanh toán.")
    order.status = "cancelled"
    order.note = f"Huỷ bởi {admin.username}"
    record_audit(db, actor_id=admin.id, action="admin_cancel_order", target_type="payment_order", target_id=order.id)
    db.commit()
    return {"order": _serialize_order(order)}


@app.get("/api/admin/pricing")
def admin_get_pricing(_admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    return {
        "prices": get_service_prices(db),
        "labels": PRICE_LABELS,
    }


@app.put("/api/admin/pricing")
def admin_put_pricing(
    body: PricingUpdateBody,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    updated = save_service_prices(db, body.prices)
    record_audit(db, actor_id=admin.id, action="update_pricing", target_type="pricing", detail=updated)
    db.commit()
    return {"prices": updated, "labels": PRICE_LABELS}


@app.get("/api/admin/ai-models")
def admin_get_ai_models(_admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    return get_ai_models_admin_view(db)


@app.put("/api/admin/ai-models")
def admin_put_ai_models(
    body: AIModelsUpdateBody,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    updated = save_ai_models_config(db, body.model_dump())
    record_audit(
        db,
        actor_id=admin.id,
        action="update_ai_models",
        target_type="ai_models",
        detail={"ai_base_url": updated["ai_base_url"], "models": updated["models"]},
    )
    db.commit()
    return updated


@app.post("/api/admin/ai-models/test")
def admin_test_ai_model(
    body: AIModelTestBody,
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    import time as _time
    import httpx as _httpx

    eff = get_effective_settings(db)
    if not eff.ai_base_url or not eff.ai_api_key:
        raise api_error(400, "AI_NOT_CONFIGURED", "Chưa cấu hình AI_BASE_URL hoặc AI_API_KEY.")
    url = f"{eff.ai_base_url.rstrip('/')}/chat/completions"
    t0 = _time.monotonic()
    try:
        resp = _httpx.post(
            url,
            headers={
                "Authorization": f"Bearer {eff.ai_api_key}",
                "Content-Type": "application/json",
            },
            json={
                "model": body.model.strip(),
                "messages": [{"role": "user", "content": "Reply ONLY: OK"}],
                "max_tokens": 12,
            },
            timeout=25.0,
        )
        latency_ms = int((_time.monotonic() - t0) * 1000)
        if resp.status_code >= 400:
            raise api_error(
                502,
                "MODEL_TEST_FAILED",
                f"Model trả HTTP {resp.status_code}: {resp.text[:200]}",
            )
        data = resp.json()
        reply = (data.get("choices", [{}])[0].get("message", {}).get("content") or "").strip()
        return {"ok": True, "model": body.model.strip(), "latency_ms": latency_ms, "reply": reply[:60]}
    except HTTPException:
        raise
    except Exception as exc:
        raise api_error(502, "MODEL_TEST_FAILED", f"Lỗi kết nối tới model: {exc}")


@app.get("/api/admin/sepay")
def admin_get_sepay(
    request: Request,
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    s = get_settings()
    scheme = "https" if is_https_request(request) else request.url.scheme
    host = request.headers.get("host") or request.url.netloc
    base = (s.public_base_url or f"{scheme}://{host}").rstrip("/")
    logs = db.scalars(
        select(SepayWebhookLog).order_by(SepayWebhookLog.created_at.desc()).limit(50)
    ).all()
    return {
        "config": get_sepay_config(db),
        "webhook_url": f"{base}/api/payments/sepay/webhook",
        "ipn_url": f"{base}/api/payments/sepay/ipn",
        "logs": [
            {
                "id": l.id,
                "created_at": l.created_at.isoformat() if l.created_at else None,
                "sepay_tx_id": l.sepay_tx_id,
                "gateway": l.gateway,
                "account_number": l.account_number,
                "transfer_type": l.transfer_type,
                "transfer_amount": int(l.transfer_amount or 0),
                "content": l.content,
                "reference_code": l.reference_code,
                "matched_order_id": l.matched_order_id,
                "status": l.status,
                "message": l.message,
            }
            for l in logs
        ],
    }


@app.put("/api/admin/sepay")
def admin_put_sepay(
    body: SepayConfigUpdateBody,
    request: Request,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    updated = save_sepay_config(db, body.model_dump())
    record_audit(
        db,
        actor_id=admin.id,
        action="update_sepay_config",
        target_type="sepay",
        detail={"bank_code": updated["bank_code"], "account_number": updated["account_number"], "enabled": updated["enabled"]},
    )
    db.commit()
    return admin_get_sepay(request, admin, db)


@app.post("/api/admin/sepay/test-webhook")
def admin_test_sepay_webhook(
    body: SepayTestWebhookBody,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    import secrets as _secrets

    code = body.order_code.strip().upper()
    order = db.scalar(select(PaymentOrder).where(PaymentOrder.order_code == code))
    if order is None:
        raise api_error(404, "ORDER_NOT_FOUND", f"Không tìm thấy đơn nạp '{code}'.")
    amt = body.amount_vnd if body.amount_vnd and body.amount_vnd > 0 else int(order.amount_vnd)
    res = process_sepay_webhook(
        db,
        {
            "id": f"TEST-{_secrets.token_hex(4).upper()}",
            "gateway": order.bank_code or "TESTBANK",
            "accountNumber": order.account_number,
            "transferType": "in",
            "transferAmount": amt,
            "content": f"TEST SEPAY WEBHOOK {code}",
            "code": code,
            "referenceCode": f"REF-{_secrets.token_hex(3).upper()}",
        },
        skip_auth=True,
    )
    record_audit(
        db,
        actor_id=admin.id,
        action="test_sepay_webhook",
        target_type="payment_order",
        target_id=order.id,
        detail={"order_code": code, "result": res},
    )
    db.commit()
    return res


@app.get("/api/admin/usage")
def admin_usage(_admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    by_model_rows = db.execute(
        select(
            AICall.model,
            AICall.role,
            func.count(AICall.id),
            func.coalesce(func.sum(AICall.input_tokens), 0),
            func.coalesce(func.sum(AICall.output_tokens), 0),
            func.coalesce(func.sum(AICall.cost_vnd), 0.0),
        ).group_by(AICall.model, AICall.role)
    ).all()

    failed_jobs = db.scalars(
        select(Job).where(Job.status == "failed").order_by(Job.updated_at.desc()).limit(30)
    ).all()

    total_jobs = int(db.scalar(select(func.count(Job.id))) or 0)
    total_pages = int(db.scalar(select(func.coalesce(func.sum(Job.total_pages), 0))) or 0)
    total_cost_vnd = float(db.scalar(select(func.coalesce(func.sum(AICall.cost_vnd), 0.0))) or 0.0)

    return {
        "summary": {
            "total_jobs": total_jobs,
            "total_pages": total_pages,
            "total_cost_vnd": round(total_cost_vnd, 2),
        },
        "ai_calls_by_model": [
            {
                "model": m,
                "role": r,
                "calls": int(cnt),
                "input_tokens": int(itok),
                "output_tokens": int(otok),
                "cost_vnd": round(float(cost), 2),
            }
            for m, r, cnt, itok, otok, cost in by_model_rows
        ],
        "failed_jobs": [_serialize_job(j) for j in failed_jobs],
    }


@app.get("/api/admin/audit-logs")
def admin_audit_logs(_admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    logs = list_audit_logs(db, limit=100)
    actor_ids = {l.actor_id for l in logs if l.actor_id}
    actors = (
        {u.id: u.username for u in db.scalars(select(User).where(User.id.in_(actor_ids))).all()}
        if actor_ids
        else {}
    )
    return {
        "items": [
            {
                "id": l.id,
                "created_at": l.created_at.isoformat() if l.created_at else None,
                "actor": actors.get(l.actor_id or "", l.actor_id or ""),
                "action": l.action,
                "target_type": l.target_type,
                "target_id": l.target_id,
                "detail": json.loads(l.detail_json) if l.detail_json else {},
            }
            for l in logs
        ]
    }


@app.get("/api/admin/settings")
def admin_get_settings(_admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    s = get_settings()
    stored = get_all_settings(db)
    return {
        "announcement": stored.get("announcement", ""),
        "max_active_jobs_per_user": int(stored.get("max_active_jobs_per_user", s.max_active_jobs_per_user)),
        "original_ttl_hours": int(stored.get("original_ttl_hours", s.original_ttl_hours)),
        "output_ttl_days": int(stored.get("output_ttl_days", s.output_ttl_days)),
        "config_warnings": s.config_warnings(),
    }


@app.put("/api/admin/settings")
def admin_put_settings(
    body: SettingsUpdateBody,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    changes: dict[str, Any] = {}
    if body.announcement is not None:
        set_setting(db, "announcement", body.announcement)
        changes["announcement"] = body.announcement
    if body.max_active_jobs_per_user is not None:
        set_setting(db, "max_active_jobs_per_user", str(body.max_active_jobs_per_user))
        changes["max_active_jobs_per_user"] = body.max_active_jobs_per_user
    if body.original_ttl_hours is not None:
        set_setting(db, "original_ttl_hours", str(body.original_ttl_hours))
        changes["original_ttl_hours"] = body.original_ttl_hours
    if body.output_ttl_days is not None:
        set_setting(db, "output_ttl_days", str(body.output_ttl_days))
        changes["output_ttl_days"] = body.output_ttl_days

    record_audit(db, actor_id=admin.id, action="update_settings", target_type="settings", detail=changes)
    db.commit()
    return admin_get_settings(admin, db)


# ---------------------------------------------------------------------------
# Static Frontend Serving (SPA fallback, same origin, port 8112)
# ---------------------------------------------------------------------------
def _resolve_frontend_dir() -> Path | None:
    s = get_settings()
    if s.frontend_dir and s.frontend_dir.is_dir():
        return s.frontend_dir
    candidates = [
        Path("/app/frontend/dist"),
        Path(__file__).resolve().parents[2] / "frontend" / "dist",
    ]
    for c in candidates:
        if c.is_dir() and (c / "index.html").is_file():
            return c
    return None


_frontend_dist = _resolve_frontend_dir()
if _frontend_dist is not None:
    assets_dir = _frontend_dist / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path.startswith("api/") or full_path == "healthz":
            raise api_error(404, "NOT_FOUND", "Không tìm thấy đường dẫn này.")
        target = (_frontend_dist / full_path).resolve()
        if target.is_file() and str(target).startswith(str(_frontend_dist.resolve())):
            return FileResponse(target)
        return FileResponse(_frontend_dist / "index.html")
