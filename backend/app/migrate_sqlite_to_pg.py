"""One-time idempotent migration script: copy existing SQLite data into PostgreSQL.

Usage inside container:
    python -m app.migrate_sqlite_to_pg /data/app.db
"""
from __future__ import annotations

import logging
import sys
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from .config import get_settings
from .db import get_engine
from .models import (
    AICall,
    Asset,
    AuditLog,
    Department,
    IRVersion,
    Job,
    JobFile,
    Page,
    SessionRow,
    Setting,
    Task,
    User,
)

logger = logging.getLogger(__name__)

# Ordered to satisfy foreign-key dependencies.
TABLES_IN_ORDER = [
    Department,
    User,
    SessionRow,
    Job,
    JobFile,
    Page,
    IRVersion,
    Asset,
    Task,
    AICall,
    AuditLog,
    Setting,
]


def _coerce_value(col, val):
    if val is None:
        return None
    if isinstance(val, datetime) and val.tzinfo is None:
        return val.replace(tzinfo=timezone.utc)
    return val


def migrate_sqlite_to_postgres(sqlite_path: Path, target_url: str | None = None) -> dict[str, int]:
    if not sqlite_path.is_file():
        raise FileNotFoundError(f"SQLite file not found: {sqlite_path}")

    settings = get_settings()
    pg_engine = get_engine(settings) if target_url is None else create_engine(target_url, future=True)
    if pg_engine.dialect.name != "postgresql":
        raise RuntimeError(f"Target database is '{pg_engine.dialect.name}', expected 'postgresql'.")

    sq_engine = create_engine(f"sqlite:///{sqlite_path.resolve().as_posix()}", future=True)
    counts: dict[str, int] = {}

    with Session(sq_engine) as sq_db, Session(pg_engine) as pg_db:
        for model in TABLES_IN_ORDER:
            table_name = model.__tablename__
            # Inspect which columns exist in SQLite table (older SQLite may lack new columns like email/google_sub)
            from sqlalchemy import inspect as sa_inspect

            sq_cols = {c["name"] for c in sa_inspect(sq_engine).get_columns(table_name)}
            model_cols = [c for c in model.__table__.columns if c.name in sq_cols]
            if not model_cols:
                counts[table_name] = 0
                continue

            rows = sq_db.execute(select(*model_cols)).mappings().all()
            inserted = 0
            for row in rows:
                pk_val = row["id"]
                if pg_db.get(model, pk_val) is not None:
                    continue
                if model is User and row.get("username"):
                    dup = pg_db.scalar(select(User).where(User.username == row["username"]))
                    if dup is not None and dup.id != pk_val:
                        # Remove freshly bootstrapped placeholder admin so original ID + FKs stay intact.
                        pg_db.delete(dup)
                        pg_db.flush()
                if model is Setting and row.get("key"):
                    dup_s = pg_db.scalar(select(Setting).where(Setting.key == row["key"]))
                    if dup_s is not None and dup_s.id != pk_val:
                        dup_s.value = row["value"]
                        continue
                data = {c.name: _coerce_value(c, row[c.name]) for c in model_cols}
                pg_db.add(model(**data))
                inserted += 1
            pg_db.commit()
            counts[table_name] = inserted
            logger.info("Migrated table %-15s: %d rows inserted (source had %d)", table_name, inserted, len(rows))

    sq_engine.dispose()
    return counts


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("/data/app.db")
    if not src.is_file():
        logger.info("No SQLite file at %s; nothing to migrate.", src)
        return
    counts = migrate_sqlite_to_postgres(src)
    total = sum(counts.values())
    logger.info("SQLite -> PostgreSQL migration finished. Total inserted: %d (%s)", total, counts)


if __name__ == "__main__":
    main()
