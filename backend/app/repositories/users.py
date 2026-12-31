"""User, department, and settings repositories (data access separated from business logic)."""
from __future__ import annotations

from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from ..models import AICall, AuditLog, Department, SessionRow, Setting, User, utcnow


def list_departments(db: Session) -> list[tuple[Department, int]]:
    depts = db.scalars(select(Department).order_by(Department.name.asc())).all()
    counts = dict(
        db.execute(
            select(User.department_id, func.count(User.id)).group_by(User.department_id)
        ).all()
    )
    return [(d, int(counts.get(d.id, 0))) for d in depts]


def get_or_create_department(db: Session, name: str) -> Department:
    clean = name.strip()
    existing = db.scalar(select(Department).where(Department.name == clean))
    if existing is not None:
        return existing
    dept = Department(name=clean)
    db.add(dept)
    db.flush()
    return dept


def get_user_by_username(db: Session, username: str) -> User | None:
    return db.scalar(select(User).where(User.username == username.strip().lower()))


def get_user_by_email(db: Session, email: str) -> User | None:
    clean = (email or "").strip().lower()
    if not clean:
        return None
    return db.scalar(select(User).where(func.lower(User.email) == clean))


def get_user_by_google_sub(db: Session, google_sub: str) -> User | None:
    clean = (google_sub or "").strip()
    if not clean:
        return None
    return db.scalar(select(User).where(User.google_sub == clean))


def get_user_by_identifier(db: Session, identifier: str) -> User | None:
    """Look up a user by username OR email (case-insensitive)."""
    clean = (identifier or "").strip().lower()
    if not clean:
        return None
    return db.scalar(
        select(User).where(or_(User.username == clean, func.lower(User.email) == clean))
    )


def cleanup_expired_sessions(db: Session) -> int:
    res = db.execute(delete(SessionRow).where(SessionRow.expires_at < utcnow()))
    db.flush()
    return int(res.rowcount or 0)


def list_users(db: Session) -> list[User]:
    return list(db.scalars(select(User).order_by(User.created_at.desc())).all())


def get_setting(db: Session, key: str, default: str = "") -> str:
    row = db.scalar(select(Setting).where(Setting.key == key))
    return row.value if row is not None else default


def set_setting(db: Session, key: str, value: str) -> Setting:
    row = db.scalar(select(Setting).where(Setting.key == key))
    if row is None:
        row = Setting(key=key, value=str(value))
        db.add(row)
    else:
        row.value = str(value)
    db.flush()
    return row


def get_all_settings(db: Session) -> dict[str, str]:
    rows = db.scalars(select(Setting)).all()
    return {r.key: r.value for r in rows}


def record_ai_call(
    db: Session,
    *,
    role: str,
    model: str,
    prompt_version: str,
    input_tokens: int = 0,
    output_tokens: int = 0,
    cost_vnd: float = 0.0,
    latency_ms: int = 0,
    status: str = "ok",
    error: str | None = None,
    task_id: str | None = None,
    job_id: str | None = None,
) -> AICall:
    row = AICall(
        task_id=task_id,
        job_id=job_id,
        role=role,
        model=model,
        prompt_version=prompt_version,
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        cost_vnd=cost_vnd,
        latency_ms=latency_ms,
        status=status,
        error=error,
    )
    db.add(row)
    db.flush()
    return row


def list_audit_logs(db: Session, *, limit: int = 100) -> list[AuditLog]:
    return list(
        db.scalars(select(AuditLog).order_by(AuditLog.created_at.desc()).limit(limit)).all()
    )
