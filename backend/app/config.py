"""Application configuration loaded from environment variables.

All AI settings (base URL, API key, per-role model names) come from the
environment so that nothing is hard-coded.  Missing values never prevent the
process from booting; instead ``config_warnings()`` reports what an admin
needs to fix and AI jobs fail with a clear message.
"""
from __future__ import annotations

import os
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

RoleName = Literal[
    "planner",
    "extractor",
    "specialist",
    "verifier",
    "adjudicator",
    "figure",
    "fallback",
]

AI_ROLES: tuple[str, ...] = (
    "planner",
    "extractor",
    "specialist",
    "verifier",
    "adjudicator",
    "figure",
)

DEFAULT_APP_SECRET = "doi-chuoi-bi-mat-nay"

_REPO_ROOT = Path(__file__).resolve().parents[2]


def _parse_dotenv(path: Path) -> dict[str, str]:
    """Minimal .env parser used only for local development runs.

    Inside Docker Compose variables arrive through ``env_file``; this helper
    lets ``pytest`` and ``python -m app.cli`` pick up a developer's ``.env``
    without adding another dependency.  Existing environment variables win.
    """
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        values[key] = value
    return values


def _as_bool(value: str, default: bool = False) -> bool:
    if value is None or value == "":
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _as_int(value: str, default: int) -> int:
    try:
        return int(value.strip())
    except (AttributeError, ValueError):
        return default


def _as_float(value: str, default: float) -> float:
    try:
        return float(value.strip())
    except (AttributeError, ValueError):
        return default


class Settings(BaseModel):
    model_config = ConfigDict(extra="ignore", frozen=True)

    # --- Application ---
    app_name: str = "Chuyển đề sang Word"
    app_secret: str = DEFAULT_APP_SECRET
    app_role: str = "app"
    session_hours: int = 12
    max_file_mb: int = 50
    max_pages_per_job: int = 200
    max_active_jobs_per_user: int = 3
    original_ttl_hours: int = 24
    output_ttl_days: int = 30

    # --- Paths / database ---
    data_dir: Path = Field(default=Path("./data"))
    database_url: str = ""
    db_pool_size: int = 20
    db_max_overflow: int = 30
    frontend_dir: Path | None = None

    # --- Public URL, Registration, Google SSO & Cloudflare Turnstile ---
    public_base_url: str = ""
    allow_registration: bool = True
    google_client_id: str = ""
    google_client_secret: str = ""
    google_redirect_uri: str = ""
    turnstile_site_key: str = ""
    turnstile_secret_key: str = ""

    # --- Concurrency ---
    web_concurrency: int = 4
    worker_concurrency: int = 4

    # --- AI API (OpenAI-compatible) ---
    ai_base_url: str = ""
    ai_api_key: str = ""
    ai_mock: bool = False
    ai_timeout_seconds: int = 120
    ai_max_retries: int = 2
    ai_model_planner: str = ""
    ai_model_extractor: str = ""
    ai_model_specialist: str = ""
    ai_model_verifier: str = ""
    ai_model_adjudicator: str = ""
    ai_model_figure: str = ""
    ai_model_fallback: str = ""
    ai_page_budget_vnd: float = 1000.0

    # --- Optional pricing (VND per 1M tokens, estimated cost for admin only) ---
    ai_price_input_vnd_per_mtok: float = 50000.0
    ai_price_output_vnd_per_mtok: float = 200000.0

    # --- Expiring links ---
    download_link_minutes: int = 60
    page_image_url_hours: int = 2

    # --- IR rendering backend for verifier / MathType preview ---
    render_backend: str = "auto"

    # --- First admin (only used on first creation) ---
    admin_username: str = "admin"
    admin_password: str = ""

    # ------------------------------------------------------------------ AI
    def role_model(self, role: str) -> str:
        """Model for a role; an empty per-role value falls back to the fallback model.

        Returns an empty string when neither is configured; callers use
        :meth:`missing_model_roles` / :meth:`ai_config_error` to report clearly.
        """
        key = f"ai_model_{role}"
        value = (getattr(self, key, "") or "").strip()
        if value:
            return value
        return (self.ai_model_fallback or "").strip()

    def missing_model_roles(self) -> list[str]:
        fallback = (self.ai_model_fallback or "").strip()
        missing: list[str] = []
        for role in AI_ROLES:
            if not (getattr(self, f"ai_model_{role}", "") or "").strip() and not fallback:
                missing.append(role)
        return missing

    def ai_config_error(self) -> str | None:
        """Return a Vietnamese error message if AI calls cannot be made, else None."""
        if self.ai_mock:
            return None
        if not (self.ai_api_key or "").strip():
            return "Chưa cấu hình khóa AI (AI_API_KEY) trong tệp .env."
        if not (self.ai_base_url or "").strip():
            return "Chưa cấu hình địa chỉ AI (AI_BASE_URL) trong tệp .env."
        missing = self.missing_model_roles()
        if missing:
            return (
                "Chưa cấu hình tên model AI cho vai "
                + ", ".join(missing)
                + " và cũng chưa có AI_MODEL_FALLBACK."
            )
        return None

    def ai_enabled(self) -> bool:
        return self.ai_config_error() is None

    def config_warnings(self) -> list[str]:
        """Warnings for the admin page (never shown to teachers)."""
        warnings: list[str] = []
        if not self.ai_mock:
            err = self.ai_config_error()
            if err:
                warnings.append(err + " Các tài liệu mới sẽ báo lỗi cho tới khi cấu hình xong.")
        if self.app_secret == DEFAULT_APP_SECRET:
            warnings.append("APP_SECRET vẫn là giá trị mẫu; nên đổi trước khi dùng thật.")
        if not (self.admin_password or "").strip():
            warnings.append("ADMIN_PASSWORD đang để trống; tạo admin bằng lệnh CLI sẽ hỏi mật khẩu.")
        return warnings

    def is_default_secret(self) -> bool:
        return self.app_secret == DEFAULT_APP_SECRET

    def google_sso_enabled(self) -> bool:
        return bool((self.google_client_id or "").strip() and (self.google_client_secret or "").strip())

    def turnstile_enabled(self) -> bool:
        return bool((self.turnstile_site_key or "").strip() and (self.turnstile_secret_key or "").strip())

    def effective_google_redirect_uri(self, request_base_url: str = "") -> str:
        if (self.google_redirect_uri or "").strip():
            return self.google_redirect_uri.strip()
        base = (self.public_base_url or request_base_url or "").strip().rstrip("/")
        return f"{base}/api/auth/callback/google"

    # ------------------------------------------------------------- storage
    def sqlalchemy_url(self) -> str:
        if self.database_url:
            return self.database_url
        return "sqlite:///" + (self.data_dir / "app.db").resolve().as_posix()

    def sqlite_path(self) -> Path | None:
        url = self.sqlalchemy_url()
        if url.startswith("sqlite:///"):
            return Path(url[len("sqlite:///"):])
        return None


def load_settings(env: dict[str, str] | None = None, env_file: Path | None = None) -> Settings:
    """Build Settings from a process environment mapping (defaults to os.environ)."""
    source: dict[str, str] = dict(os.environ if env is None else env)
    if env_file is None:
        env_file = _REPO_ROOT / ".env"
    if env_file is not None and env_file.is_file():
        for key, value in _parse_dotenv(env_file).items():
            source.setdefault(key, value)

    get = source.get

    def opt_path(key: str) -> Path | None:
        value = (get(key) or "").strip()
        return Path(value) if value else None

    return Settings(
        app_name=get("APP_NAME", "Chuyển đề sang Word") or "Chuyển đề sang Word",
        app_secret=get("APP_SECRET", DEFAULT_APP_SECRET) or DEFAULT_APP_SECRET,
        app_role=(get("APP_ROLE", "app") or "app").strip().lower(),
        session_hours=_as_int(get("SESSION_HOURS", ""), 12),
        max_file_mb=_as_int(get("MAX_FILE_MB", ""), 50),
        max_pages_per_job=_as_int(get("MAX_PAGES_PER_JOB", ""), 200),
        max_active_jobs_per_user=_as_int(get("MAX_ACTIVE_JOBS_PER_USER", ""), 3),
        original_ttl_hours=_as_int(get("ORIGINAL_TTL_HOURS", ""), 24),
        output_ttl_days=_as_int(get("OUTPUT_TTL_DAYS", ""), 30),
        data_dir=Path((get("DATA_DIR", "") or "./data").strip()),
        database_url=(get("DATABASE_URL", "") or "").strip(),
        db_pool_size=_as_int(get("DB_POOL_SIZE", ""), 20),
        db_max_overflow=_as_int(get("DB_MAX_OVERFLOW", ""), 30),
        frontend_dir=opt_path("FRONTEND_DIR"),
        public_base_url=(get("PUBLIC_BASE_URL", "") or "").strip().rstrip("/"),
        allow_registration=_as_bool(get("ALLOW_REGISTRATION", ""), True),
        google_client_id=(get("GOOGLE_CLIENT_ID", "") or "").strip(),
        google_client_secret=(get("GOOGLE_CLIENT_SECRET", "") or "").strip(),
        google_redirect_uri=(get("GOOGLE_REDIRECT_URI", "") or "").strip(),
        turnstile_site_key=(get("TURNSTILE_SITE_KEY", "") or "").strip(),
        turnstile_secret_key=(get("TURNSTILE_SECRET_KEY", "") or "").strip(),
        web_concurrency=_as_int(get("WEB_CONCURRENCY", ""), 4),
        worker_concurrency=_as_int(get("WORKER_CONCURRENCY", ""), 4),
        ai_base_url=(get("AI_BASE_URL", "") or "").strip().rstrip("/"),
        ai_api_key=(get("AI_API_KEY", "") or "").strip(),
        ai_mock=_as_bool(get("AI_MOCK", ""), False),
        ai_timeout_seconds=_as_int(get("AI_TIMEOUT_SECONDS", ""), 120),
        ai_max_retries=_as_int(get("AI_MAX_RETRIES", ""), 2),
        ai_model_planner=(get("AI_MODEL_PLANNER", "") or "").strip(),
        ai_model_extractor=(get("AI_MODEL_EXTRACTOR", "") or "").strip(),
        ai_model_specialist=(get("AI_MODEL_SPECIALIST", "") or "").strip(),
        ai_model_verifier=(get("AI_MODEL_VERIFIER", "") or "").strip(),
        ai_model_adjudicator=(get("AI_MODEL_ADJUDICATOR", "") or "").strip(),
        ai_model_figure=(get("AI_MODEL_FIGURE", "") or "").strip(),
        ai_model_fallback=(get("AI_MODEL_FALLBACK", "") or "").strip(),
        ai_page_budget_vnd=_as_float(get("AI_PAGE_BUDGET_VND", ""), 1000.0),
        ai_price_input_vnd_per_mtok=_as_float(get("AI_PRICE_INPUT_VND_PER_MTOK", ""), 50000.0),
        ai_price_output_vnd_per_mtok=_as_float(get("AI_PRICE_OUTPUT_VND_PER_MTOK", ""), 200000.0),
        download_link_minutes=_as_int(get("DOWNLOAD_LINK_MINUTES", ""), 60),
        page_image_url_hours=_as_int(get("PAGE_IMAGE_URL_HOURS", ""), 2),
        render_backend=(get("RENDER_BACKEND", "") or "auto").strip().lower(),
        admin_username=(get("ADMIN_USERNAME", "") or "admin").strip() or "admin",
        admin_password=get("ADMIN_PASSWORD", "") or "",
    )


_cached: Settings | None = None


def get_settings() -> Settings:
    global _cached
    if _cached is None:
        _cached = load_settings()
    return _cached


def reset_settings_cache() -> None:
    global _cached
    _cached = None
