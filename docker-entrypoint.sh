#!/bin/sh
set -e

mkdir -p "${DATA_DIR:-/data}/uploads" "${DATA_DIR:-/data}/pages" "${DATA_DIR:-/data}/assets" "${DATA_DIR:-/data}/outputs"

if [ "${APP_ROLE}" = "worker" ]; then
    exec python -m app.worker
else
    exec uvicorn app.main:app --host 0.0.0.0 --port 8112 --proxy-headers
fi
