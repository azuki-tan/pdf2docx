"""Job creation, upload validation, cancellation, retry, and deletion services (spec §9, §12)."""
from __future__ import annotations

import logging
from datetime import timedelta
from pathlib import Path

from fastapi import UploadFile
from sqlalchemy.orm import Session

from ..config import Settings, get_settings
from ..models import Job, JobFile, Page, User, utcnow
from ..pipeline.preprocess import count_pdf_pages
from ..repositories.jobs import (
    count_active_jobs_for_user,
    get_job_pages,
    recompute_job_status,
)
from ..repositories.tasks import cancel_job_tasks, enqueue_task
from ..repositories.users import get_setting
from ..security import api_error
from .billing import debit_wallet, price_for_mode
from .storage import (
    ALLOWED_MIMES,
    allocate_path,
    detect_mime,
    remove_job_dirs,
)

logger = logging.getLogger(__name__)

VALID_MODES = {"clean_exam", "restore_clean", "handwriting", "auto"}


def _effective_int_setting(db: Session, key: str, fallback: int) -> int:
    raw = get_setting(db, key, "")
    if raw:
        try:
            return int(raw)
        except ValueError:
            pass
    return fallback


async def create_job_from_uploads(
    db: Session,
    *,
    user: User,
    files: list[UploadFile],
    mode: str,
    title: str,
    shared_with_department: bool,
    settings: Settings | None = None,
) -> Job:
    s = settings or get_settings()
    if not files:
        raise api_error(400, "NO_FILES", "Vui lòng chọn ít nhất một tệp PDF hoặc ảnh.")
    if mode not in VALID_MODES:
        raise api_error(400, "INVALID_MODE", "Chế độ xử lý không hợp lệ.")

    max_active = _effective_int_setting(db, "max_active_jobs_per_user", s.max_active_jobs_per_user)
    active_count = count_active_jobs_for_user(db, user.id)
    if active_count >= max_active:
        raise api_error(
            429,
            "QUOTA_ACTIVE_JOBS",
            f"Thầy/cô đang có {active_count} tài liệu đang xử lý (giới hạn {max_active}). Vui lòng chờ hoàn thành bớt trước khi tải thêm.",
        )

    max_bytes = s.max_file_mb * 1024 * 1024
    max_pages = s.max_pages_per_job
    orig_ttl_hours = _effective_int_setting(db, "original_ttl_hours", s.original_ttl_hours)
    out_ttl_days = _effective_int_setting(db, "output_ttl_days", s.output_ttl_days)

    now = utcnow()
    clean_title = (title or "").strip()
    if not clean_title:
        first_name = Path(files[0].filename or "tai-lieu").stem
        clean_title = first_name[:200] or "Tài liệu mới"

    job = Job(
        owner_id=user.id,
        department_id=user.department_id,
        title=clean_title[:250],
        mode=mode,
        status="queued",
        total_pages=0,
        done_pages=0,
        review_count=0,
        shared_with_department=bool(shared_with_department and user.department_id),
        original_expires_at=now + timedelta(hours=max(1, orig_ttl_hours)),
        output_expires_at=now + timedelta(days=max(1, out_ttl_days)),
    )
    db.add(job)
    db.flush()

    total_pages = 0
    try:
        for idx, up in enumerate(files):
            raw = await up.read()
            if not raw:
                raise api_error(400, "EMPTY_FILE", f"Tệp '{up.filename or idx}' bị rỗng.")
            if len(raw) > max_bytes:
                raise api_error(
                    400,
                    "FILE_TOO_LARGE",
                    f"Tệp '{up.filename or idx}' vượt quá giới hạn {s.max_file_mb} MB.",
                )
            mime = detect_mime(raw[:32])
            if mime not in ALLOWED_MIMES:
                raise api_error(
                    400,
                    "UNSUPPORTED_MIME",
                    f"Tệp '{up.filename or idx}' không phải định dạng PDF, JPG, PNG hoặc WebP hợp lệ.",
                )

            ext = ALLOWED_MIMES[mime]
            abs_path, rel_path = allocate_path("uploads", job.id, ext, prefix=f"f{idx:03d}_", settings=s)
            abs_path.write_bytes(raw)

            if mime == "application/pdf":
                try:
                    pcount = count_pdf_pages(abs_path)
                except Exception as exc:
                    raise api_error(
                        400,
                        "INVALID_PDF",
                        f"Không thể đọc tệp PDF '{up.filename or idx}'. Tệp có thể bị hỏng hoặc có mật khẩu.",
                    ) from exc
                if pcount < 1:
                    raise api_error(400, "EMPTY_PDF", f"Tệp PDF '{up.filename or idx}' không có trang nào.")
            else:
                pcount = 1

            total_pages += pcount
            if total_pages > max_pages:
                raise api_error(
                    400,
                    "TOO_MANY_PAGES",
                    f"Tổng số trang ({total_pages}) vượt quá giới hạn {max_pages} trang cho mỗi tài liệu.",
                )

            db.add(
                JobFile(
                    job_id=job.id,
                    original_name=(up.filename or f"file-{idx + 1}{ext}")[:250],
                    stored_path=rel_path,
                    mime=mime,
                    size_bytes=len(raw),
                    page_count=pcount,
                    file_index=idx,
                )
            )
    except Exception:
        db.rollback()
        remove_job_dirs(job.id, s)
        raise

    job.total_pages = total_pages
    # Commercial billing: charge pages * unit_price atomically before enqueueing
    service_code, unit_price = price_for_mode(db, mode)
    total_cost = total_pages * unit_price
    if total_cost > 0:
        try:
            debit_wallet(
                db,
                user.id,
                total_cost,
                kind="usage",
                service_code=service_code,
                ref_type="job",
                ref_id=job.id,
                description=f"Chuyển đề '{job.title}' ({total_pages} trang × {unit_price:,}đ)",
                meta={"mode": mode, "pages": total_pages, "unit_price": unit_price},
            )
        except Exception:
            db.rollback()
            remove_job_dirs(job.id, s)
            raise

    enqueue_task(db, kind="split_job", job_id=job.id, priority=10)
    db.commit()
    db.refresh(job)
    logger.info("Created job_id=%s pages=%d mode=%s cost=%d", job.id, total_pages, mode, total_cost)
    return job


def cancel_job(db: Session, job: Job) -> Job:
    cancel_job_tasks(db, job.id)
    job.status = "cancelled"
    job.error_message = "Đã huỷ theo yêu cầu."
    for p in get_job_pages(db, job.id):
        if p.status in {"pending", "processing"}:
            p.status = "cancelled"
    db.commit()
    db.refresh(job)
    return job


def retry_page(db: Session, job: Job, page: Page) -> Page:
    page.status = "pending"
    page.error_message = None
    if job.status in {"failed", "cancelled", "completed", "needs_review"}:
        job.status = "processing"
        job.error_message = None
    enqueue_task(db, kind="process_page", job_id=job.id, page_id=page.id, priority=5)
    db.commit()
    db.refresh(page)
    return page


def delete_job(db: Session, job: Job, settings: Settings | None = None) -> None:
    job_id = job.id
    cancel_job_tasks(db, job_id)
    db.delete(job)
    db.commit()
    remove_job_dirs(job_id, settings)
    logger.info("Deleted job_id=%s and associated files", job_id)
