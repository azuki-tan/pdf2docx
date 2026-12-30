"""TTL retention cleanup service (spec §12).

- Original uploaded files deleted after ``ORIGINAL_TTL_HOURS`` (default 24h).
- Page images, assets, exports, and expired job data deleted after ``OUTPUT_TTL_DAYS`` (default 30d).
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import Settings, get_settings
from ..models import Asset, Job, JobFile, Page, SessionRow, utcnow
from .storage import remove_file_safe, remove_job_dirs

logger = logging.getLogger(__name__)


def _as_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def run_ttl_cleanup(db: Session, settings: Settings | None = None) -> dict[str, int]:
    """Delete expired uploads, expired job outputs, and expired sessions."""
    s = settings or get_settings()
    now = utcnow()
    deleted_uploads = 0
    deleted_jobs = 0
    deleted_sessions = 0

    # 1. Expired sessions
    for sess in db.scalars(select(SessionRow)).all():
        exp = _as_utc(sess.expires_at)
        if exp is not None and exp < now:
            db.delete(sess)
            deleted_sessions += 1

    # 2. Expired original uploads (keep job/IR/outputs)
    for job in db.scalars(select(Job)).all():
        orig_exp = _as_utc(job.original_expires_at)
        out_exp = _as_utc(job.output_expires_at)

        if out_exp is not None and out_exp < now:
            remove_job_dirs(job.id, s)
            db.delete(job)
            deleted_jobs += 1
            continue

        if orig_exp is not None and orig_exp < now:
            files = db.scalars(select(JobFile).where(JobFile.job_id == job.id)).all()
            for jf in files:
                if jf.stored_path and remove_file_safe(jf.stored_path, s):
                    deleted_uploads += 1
                    jf.stored_path = ""

    db.commit()
    summary = {
        "deleted_uploads": deleted_uploads,
        "deleted_jobs": deleted_jobs,
        "deleted_sessions": deleted_sessions,
    }
    if any(summary.values()):
        logger.info("TTL cleanup completed: %s", summary)
    return summary
