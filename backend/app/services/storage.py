"""Safe filesystem storage under DATA_DIR (spec §4.1, §9, §12).

Database columns only store paths relative to ``DATA_DIR`` using POSIX slashes.
This module prevents path traversal, generates random file names for uploads,
and validates magic bytes for PDF / PNG / JPEG / WebP uploads.
"""
from __future__ import annotations

import re
import shutil
import unicodedata
import uuid
from pathlib import Path

from ..config import Settings, get_settings

ALLOWED_MIMES: dict[str, str] = {
    "application/pdf": ".pdf",
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
}


class StorageError(ValueError):
    pass


def ensure_data_dirs(settings: Settings | None = None) -> Path:
    s = settings or get_settings()
    base = s.data_dir.resolve()
    for sub in ("uploads", "pages", "assets", "outputs"):
        (base / sub).mkdir(parents=True, exist_ok=True)
    return base


def detect_mime(header: bytes) -> str | None:
    """Detect real MIME type from file magic bytes (never trust filename extension)."""
    if len(header) >= 5 and header[:5] == b"%PDF-":
        return "application/pdf"
    if len(header) >= 8 and header[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if len(header) >= 3 and header[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if len(header) >= 12 and header[:4] == b"RIFF" and header[8:12] == b"WEBP":
        return "image/webp"
    return None


def safe_resolve(rel_path: str, settings: Settings | None = None) -> Path:
    """Resolve a DB relative path inside DATA_DIR, blocking path traversal."""
    base = ensure_data_dirs(settings)
    if not rel_path or rel_path.startswith(("/", "\\")) or ".." in Path(rel_path).parts:
        raise StorageError("Đường dẫn tệp không hợp lệ.")
    target = (base / rel_path).resolve()
    try:
        target.relative_to(base)
    except ValueError as exc:
        raise StorageError("Đường dẫn tệp nằm ngoài thư mục dữ liệu.") from exc
    return target


def to_rel_path(abs_path: Path, settings: Settings | None = None) -> str:
    base = ensure_data_dirs(settings)
    return abs_path.resolve().relative_to(base).as_posix()


def allocate_path(
    category: str,
    job_id: str,
    suffix: str,
    *,
    prefix: str = "",
    settings: Settings | None = None,
) -> tuple[Path, str]:
    """Allocate a new unique file path under DATA_DIR/<category>/<job_id>/."""
    if category not in {"uploads", "pages", "assets", "outputs"}:
        raise StorageError(f"Danh mục lưu trữ không hợp lệ: {category}")
    base = ensure_data_dirs(settings)
    folder = (base / category / job_id).resolve()
    folder.relative_to(base)
    folder.mkdir(parents=True, exist_ok=True)
    clean_suffix = suffix if suffix.startswith(".") else f".{suffix}"
    name = f"{prefix}{uuid.uuid4().hex}{clean_suffix}"
    abs_path = folder / name
    return abs_path, to_rel_path(abs_path, settings)


def remove_file_safe(rel_path: str | None, settings: Settings | None = None) -> bool:
    if not rel_path:
        return False
    try:
        p = safe_resolve(rel_path, settings)
    except StorageError:
        return False
    if p.is_file():
        p.unlink(missing_ok=True)
        return True
    return False


def remove_job_dirs(job_id: str, settings: Settings | None = None) -> int:
    """Remove all directories belonging to a job across uploads/pages/assets/outputs."""
    base = ensure_data_dirs(settings)
    removed = 0
    for cat in ("uploads", "pages", "assets", "outputs"):
        folder = (base / cat / job_id).resolve()
        try:
            folder.relative_to(base)
        except ValueError:
            continue
        if folder.is_dir():
            shutil.rmtree(folder, ignore_errors=True)
            removed += 1
    return removed


def safe_download_filename(title: str, suffix: str) -> str:
    """Create a safe download filename like '<title>-word-equation.docx'."""
    norm = unicodedata.normalize("NFC", (title or "tai-lieu").strip())
    cleaned = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "-", norm)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .-_")
    if not cleaned:
        cleaned = "tai-lieu"
    if len(cleaned) > 80:
        cleaned = cleaned[:80].rstrip(" .-_")
    return f"{cleaned}{suffix}"
