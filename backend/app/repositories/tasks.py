"""Task queue repository backed by SQLite with lease + retry semantics (spec §7)."""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import and_, or_, select, text
from sqlalchemy.orm import Session

from ..models import Task, utcnow

LEASE_MINUTES = 10
MAX_TASK_ATTEMPTS = 3


def enqueue_task(
    db: Session,
    *,
    kind: str,
    job_id: str | None = None,
    page_id: str | None = None,
    payload: dict[str, Any] | None = None,
    priority: int = 0,
) -> Task:
    task = Task(
        job_id=job_id,
        page_id=page_id,
        kind=kind,
        status="queued",
        payload_json=json.dumps(payload or {}, ensure_ascii=False),
        attempts=0,
        priority=priority,
    )
    db.add(task)
    db.flush()
    return task


def claim_next_task(db: Session, worker_id: str, *, lease_minutes: int = LEASE_MINUTES) -> Task | None:
    """Atomically claim one queued or lease-expired task.

    Uses ``BEGIN IMMEDIATE`` on SQLite and ``FOR UPDATE SKIP LOCKED`` on
    PostgreSQL so multiple concurrent workers never contend on the same row.
    """
    now = utcnow()
    lease_until = now + timedelta(minutes=lease_minutes)

    dialect = db.bind.dialect.name if db.bind is not None else ""
    is_sqlite = dialect == "sqlite"
    is_postgres = dialect == "postgresql"
    if is_sqlite:
        db.rollback()
        db.execute(text("BEGIN IMMEDIATE"))

    try:
        # First fail any expired running tasks that already exhausted max attempts.
        expired_stmt = select(Task).where(
            and_(
                Task.status == "running",
                Task.lease_until.is_not(None),
                Task.lease_until < now,
            )
        )
        if is_postgres:
            expired_stmt = expired_stmt.with_for_update(skip_locked=True)
        for expired in db.scalars(expired_stmt).all():
            if expired.attempts >= MAX_TASK_ATTEMPTS:
                expired.status = "failed"
                expired.last_error = expired.last_error or "Quá thời gian xử lý (hết hạn lease nhiều lần)."
                expired.lease_until = None
            else:
                expired.status = "queued"
                expired.lease_until = None
                expired.worker_id = None
        db.flush()

        candidate_stmt = (
            select(Task)
            .where(
                and_(
                    Task.status == "queued",
                    Task.attempts < MAX_TASK_ATTEMPTS,
                )
            )
            .order_by(Task.priority.desc(), Task.created_at.asc())
            .limit(1)
        )
        if is_postgres:
            candidate_stmt = candidate_stmt.with_for_update(skip_locked=True)
        task = db.scalar(candidate_stmt)
        if task is None:
            db.commit()
            return None

        task.status = "running"
        task.attempts += 1
        task.worker_id = worker_id
        task.lease_until = lease_until
        task.updated_at = now
        db.commit()
        db.refresh(task)
        return task
    except Exception:
        db.rollback()
        raise


def complete_task(db: Session, task_id: str) -> None:
    task = db.get(Task, task_id)
    if task is not None:
        task.status = "completed"
        task.lease_until = None
        task.last_error = None
        task.updated_at = utcnow()
        db.commit()


def fail_task(db: Session, task_id: str, error_message: str, *, retryable: bool = True) -> None:
    task = db.get(Task, task_id)
    if task is None:
        return
    task.last_error = (error_message or "")[:2000]
    task.lease_until = None
    task.updated_at = utcnow()
    if retryable and task.attempts < MAX_TASK_ATTEMPTS:
        task.status = "queued"
        task.worker_id = None
    else:
        task.status = "failed"
    db.commit()


def cancel_job_tasks(db: Session, job_id: str) -> int:
    stmt = select(Task).where(
        and_(
            Task.job_id == job_id,
            or_(Task.status == "queued", Task.status == "running"),
        )
    )
    rows = db.scalars(stmt).all()
    for t in rows:
        t.status = "cancelled"
        t.lease_until = None
    db.flush()
    return len(rows)
