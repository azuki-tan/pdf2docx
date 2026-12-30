"""Job, page, IR version, and asset repositories."""
from __future__ import annotations

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from ..models import Asset, IRVersion, Job, JobFile, Page, User


def list_jobs_for_user(
    db: Session,
    user: User,
    *,
    scope: str = "mine",
    status: str | None = None,
    q: str | None = None,
    page: int = 1,
    page_size: int = 20,
) -> tuple[list[Job], int]:
    conds = []
    if scope == "shared" and user.department_id:
        conds.append(
            and_(
                Job.shared_with_department.is_(True),
                Job.department_id == user.department_id,
            )
        )
    elif scope == "all" and user.role == "admin":
        pass
    elif scope == "accessible":
        if user.department_id:
            conds.append(
                or_(
                    Job.owner_id == user.id,
                    and_(
                        Job.shared_with_department.is_(True),
                        Job.department_id == user.department_id,
                    ),
                )
            )
        else:
            conds.append(Job.owner_id == user.id)
    else:
        conds.append(Job.owner_id == user.id)

    if status and status != "all":
        conds.append(Job.status == status)
    if q and q.strip():
        conds.append(Job.title.ilike(f"%{q.strip()}%"))

    where_clause = and_(*conds) if conds else True
    total = int(db.scalar(select(func.count(Job.id)).where(where_clause)) or 0)
    offset = max(0, (page - 1) * page_size)
    rows = list(
        db.scalars(
            select(Job)
            .where(where_clause)
            .order_by(Job.created_at.desc())
            .offset(offset)
            .limit(page_size)
        ).all()
    )
    return rows, total


def count_active_jobs_for_user(db: Session, user_id: str) -> int:
    return int(
        db.scalar(
            select(func.count(Job.id)).where(
                and_(
                    Job.owner_id == user_id,
                    Job.status.in_(["queued", "processing"]),
                )
            )
        )
        or 0
    )


def get_job_pages(db: Session, job_id: str) -> list[Page]:
    return list(
        db.scalars(select(Page).where(Page.job_id == job_id).order_by(Page.page_index.asc())).all()
    )


def get_page_by_index(db: Session, job_id: str, page_index: int) -> Page | None:
    return db.scalar(
        select(Page).where(and_(Page.job_id == job_id, Page.page_index == page_index))
    )


def get_latest_ir(db: Session, page_id: str) -> IRVersion | None:
    return db.scalar(
        select(IRVersion)
        .where(IRVersion.page_id == page_id)
        .order_by(IRVersion.version.desc())
        .limit(1)
    )


def append_ir_version(
    db: Session,
    *,
    page_id: str,
    source: str,
    ir_json: str,
    created_by: str | None = None,
) -> IRVersion:
    latest = get_latest_ir(db, page_id)
    next_ver = (latest.version + 1) if latest is not None else 1
    row = IRVersion(
        page_id=page_id,
        version=next_ver,
        source=source,
        ir_json=ir_json,
        created_by=created_by,
    )
    db.add(row)
    db.flush()
    return row


def recompute_job_status(db: Session, job: Job) -> None:
    """Recompute job done_pages, review_count, and aggregate status from pages."""
    if job.status == "cancelled":
        return
    pages = get_job_pages(db, job.id)
    if not pages:
        return
    job.total_pages = len(pages)
    done = [p for p in pages if p.status in {"completed", "needs_review"}]
    failed = [p for p in pages if p.status == "failed"]
    pending = [p for p in pages if p.status in {"pending", "processing"}]
    job.done_pages = len(done)
    job.review_count = sum(int(p.review_count or 0) for p in pages)

    if pending:
        job.status = "processing"
    elif failed and not done:
        job.status = "failed"
        job.error_message = failed[0].error_message or "Không thể xử lý các trang trong tài liệu."
    elif failed:
        job.status = "needs_review"
        job.error_message = f"Có {len(failed)} trang gặp lỗi, thầy/cô có thể bấm chạy lại từng trang."
    elif job.review_count > 0:
        job.status = "needs_review"
        job.error_message = None
    else:
        job.status = "completed"
        job.error_message = None
    db.flush()


def list_job_files(db: Session, job_id: str) -> list[JobFile]:
    return list(
        db.scalars(select(JobFile).where(JobFile.job_id == job_id).order_by(JobFile.file_index.asc())).all()
    )


def list_page_assets(db: Session, page_id: str) -> list[Asset]:
    return list(db.scalars(select(Asset).where(Asset.page_id == page_id)).all())
