# Multi-stage Dockerfile (spec §4.2, §5.1)
# Stage 1: Build static React + TypeScript + Vite frontend
FROM node:22-alpine AS frontend-build
WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm install --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# Stage 2: Runtime Python 3.12 (FastAPI + Worker + built frontend)
FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DATA_DIR=/data \
    FRONTEND_DIR=/app/frontend/dist

# System libraries needed by OpenCV headless, PyMuPDF, Pillow, matplotlib, lxml, SVG rasterization,
# and LibreOffice headless for human-eye visual verification of rendered DOCX pages
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    libfreetype6 \
    libpng16-16 \
    fonts-dejavu-core \
    fonts-liberation \
    fonts-opensymbol \
    librsvg2-bin \
    libreoffice-writer-nogui \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY backend/pyproject.toml /app/backend/pyproject.toml
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir /app/backend

COPY backend/ /app/backend/
COPY --from=frontend-build /frontend/dist /app/frontend/dist
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh && \
    mkdir -p /data && \
    useradd --create-home --shell /bin/bash appuser && \
    chown -R appuser:appuser /app /data

WORKDIR /app/backend
USER appuser

EXPOSE 8112
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
