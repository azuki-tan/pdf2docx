#!/bin/sh
set -e

mkdir -p "${DATA_DIR:-/data}/uploads" "${DATA_DIR:-/data}/pages" "${DATA_DIR:-/data}/assets" "${DATA_DIR:-/data}/outputs"

if [ "${APP_ROLE}" = "worker" ]; then
    exec python -m app.worker
else
    python -c "
import time
from sqlalchemy import text
from app.config import get_settings
from app.db import get_engine
from app.main import run_migrations, _bootstrap_first_admin

s = get_settings()
engine = get_engine(s)
for attempt in range(30):
    try:
        with engine.connect() as conn:
            conn.execute(text('SELECT 1'))
        break
    except Exception:
        if attempt == 29:
            raise
        time.sleep(1)

run_migrations(s)
_bootstrap_first_admin(s)
"
    export SKIP_STARTUP_MIGRATIONS=1
    exec uvicorn app.main:app \
        --host 0.0.0.0 \
        --port 8112 \
        --workers "${WEB_CONCURRENCY:-4}" \
        --limit-concurrency 200 \
        --backlog 2048 \
        --proxy-headers \
        --forwarded-allow-ips='*'
fi
