"""Background worker process polling the SQLite tasks table (spec §4.1, §7)."""
from __future__ import annotations

import logging
import os
import signal
import socket
import threading
import time

from sqlalchemy import inspect, select

from .config import get_settings
from .db import get_engine, new_session
from .logging_config import setup_logging
from .models import Job, Page, Task
from .pipeline.job_verifier import verify_whole_job
from .pipeline.page_pipeline import process_page
from .pipeline.preprocess import split_file_to_pages
from .repositories.jobs import get_job_pages, get_page_by_index, list_job_files, recompute_job_status
from .repositories.tasks import claim_next_task, complete_task, enqueue_task, fail_task
from .repositories.users import cleanup_expired_sessions
from .services.billing import get_effective_settings
from .services.retention import run_ttl_cleanup

logger = logging.getLogger(__name__)

_stop_requested = False


def _handle_signal(signum, _frame):
    global _stop_requested
    logger.info("Worker received signal %s; shutting down after current task.", signum)
    _stop_requested = True


def wait_for_schema(timeout_seconds: int = 60) -> None:
    deadline = time.monotonic() + timeout_seconds
    engine = get_engine()
    while time.monotonic() < deadline:
        try:
            tables = inspect(engine).get_table_names()
            if "tasks" in tables and "jobs" in tables:
                return
        except Exception:
            pass
        time.sleep(1.0)
    raise RuntimeError("Database schema did not become ready in time.")


def handle_split_job(task: Task) -> None:
    settings = get_settings()
    db = new_session(settings)
    try:
        job = db.get(Job, task.job_id) if task.job_id else None
        if job is None or job.status == "cancelled":
            complete_task(db, task.id)
            return

        job.status = "processing"
        db.commit()

        files = list_job_files(db, job.id)
        page_cursor = 0
        created_pages: list[Page] = []

        for jf in files:
            rendered = split_file_to_pages(
                jf.stored_path,
                jf.mime,
                job.id,
                page_cursor,
                settings=settings,
            )
            page_cursor += len(rendered)
            for item in rendered:
                # Idempotent: reuse existing page if split_job is retried.
                existing = get_page_by_index(db, job.id, item["page_index"])
                if existing is None:
                    p = Page(
                        job_id=job.id,
                        page_index=item["page_index"],
                        image_path=item["image_path"],
                        orig_image_path=item["orig_image_path"],
                        width=item["width"],
                        height=item["height"],
                        status="pending",
                        text_layer=item["text_layer"],
                        source_file_id=jf.id,
                    )
                    db.add(p)
                    db.flush()
                    created_pages.append(p)
                else:
                    created_pages.append(existing)

        job.total_pages = len(created_pages)
        # Enqueue process_page tasks in reading order (page 0 highest priority so first page appears fast).
        for p in created_pages:
            if p.status == "pending":
                enqueue_task(
                    db,
                    kind="process_page",
                    job_id=job.id,
                    page_id=p.id,
                    priority=max(0, 1000 - p.page_index),
                )
        db.commit()
        complete_task(db, task.id)
        logger.info("Split job_id=%s into %d pages", job.id, len(created_pages))
    except Exception as exc:
        logger.exception("split_job failed for job_id=%s task_id=%s", task.job_id, task.id)
        job = db.get(Job, task.job_id) if task.job_id else None
        if job is not None:
            job.status = "failed"
            job.error_message = f"Lỗi tách trang: {exc}"
            db.commit()
        fail_task(db, task.id, str(exc), retryable=False)
    finally:
        db.close()


def _maybe_enqueue_verify_job(db, job: Job) -> None:
    """Enqueue whole-document visual verification once all pages reach a terminal state."""
    all_pages = get_job_pages(db, job.id)
    if not all_pages:
        return
    if all(p.status in {"completed", "needs_review", "failed"} for p in all_pages):
        existing_verify = db.scalar(
            select(Task).where(
                Task.job_id == job.id,
                Task.kind == "verify_job",
                Task.status.in_(["queued", "running"]),
            )
        )
        if existing_verify is None:
            enqueue_task(db, kind="verify_job", job_id=job.id, priority=1)
            db.commit()


def handle_process_page(task: Task) -> None:
    settings = get_settings()
    db = new_session(settings)
    try:
        job = db.get(Job, task.job_id) if task.job_id else None
        page = db.get(Page, task.page_id) if task.page_id else None
        if job is None or page is None or job.status == "cancelled":
            complete_task(db, task.id)
            return

        page.status = "processing"
        page.error_message = None
        db.commit()

        eff_settings = get_effective_settings(db, settings)
        process_page(db, job, page, task_id=task.id, settings=eff_settings)
        complete_task(db, task.id)
        logger.info("Processed job_id=%s page=%d status=%s", job.id, page.page_index, page.status)

        _maybe_enqueue_verify_job(db, job)
    except Exception as exc:
        logger.exception("process_page failed for job_id=%s page_id=%s task_id=%s", task.job_id, task.page_id, task.id)
        page = db.get(Page, task.page_id) if task.page_id else None
        job = db.get(Job, task.job_id) if task.job_id else None
        retryable = getattr(exc, "retryable", False)
        if page is not None:
            page.status = "failed"
            page.error_message = str(exc)[:500]
        if job is not None:
            recompute_job_status(db, job)
        db.commit()
        fail_task(db, task.id, str(exc), retryable=bool(retryable))
        if job is not None and not retryable:
            _maybe_enqueue_verify_job(db, job)
    finally:
        db.close()


def handle_verify_job(task: Task) -> None:
    settings = get_settings()
    db = new_session(settings)
    try:
        job = db.get(Job, task.job_id) if task.job_id else None
        if job is None or job.status == "cancelled":
            complete_task(db, task.id)
            return
        eff_settings = get_effective_settings(db, settings)
        verify_whole_job(db, job, task_id=task.id, settings=eff_settings)
        complete_task(db, task.id)
    except Exception as exc:
        logger.exception("verify_job failed for job_id=%s task_id=%s", task.job_id, task.id)
        fail_task(db, task.id, str(exc), retryable=False)
    finally:
        db.close()


def run_once(worker_id: str) -> bool:
    """Claim and process a single task; returns True if a task was processed."""
    db = new_session()
    try:
        task = claim_next_task(db, worker_id)
    finally:
        db.close()

    if task is None:
        return False

    if task.kind == "split_job":
        handle_split_job(task)
    elif task.kind == "process_page":
        handle_process_page(task)
    elif task.kind == "verify_job":
        handle_verify_job(task)
    else:
        db2 = new_session()
        try:
            fail_task(db2, task.id, f"Loại tác vụ không hỗ trợ: {task.kind}", retryable=False)
        finally:
            db2.close()
    return True


def _worker_thread_loop(worker_id: str, *, run_cleanup: bool = False) -> None:
    logger.info("Worker thread %s started", worker_id)
    last_cleanup = 0.0
    while not _stop_requested:
        if run_cleanup:
            now = time.monotonic()
            if now - last_cleanup >= 3600.0:
                db = new_session()
                try:
                    run_ttl_cleanup(db)
                    removed = cleanup_expired_sessions(db)
                    db.commit()
                    if removed:
                        logger.info("Cleaned up %d expired sessions", removed)
                except Exception:
                    logger.exception("Periodic TTL/session cleanup failed")
                finally:
                    db.close()
                last_cleanup = now

        try:
            did_work = run_once(worker_id)
        except Exception:
            logger.exception("Worker loop error (%s)", worker_id)
            did_work = False

        if not did_work:
            time.sleep(0.75)

    logger.info("Worker thread %s stopped cleanly.", worker_id)


def main() -> None:
    setup_logging()
    signal.signal(signal.SIGINT, _handle_signal)
    signal.signal(signal.SIGTERM, _handle_signal)

    settings = get_settings()
    base_id = f"{socket.gethostname()}-{os.getpid()}"
    concurrency = max(1, min(16, settings.worker_concurrency))
    logger.info("Starting exam2word worker %s (concurrency=%d)", base_id, concurrency)
    wait_for_schema()

    if concurrency == 1:
        _worker_thread_loop(base_id, run_cleanup=True)
        return

    threads: list[threading.Thread] = []
    for idx in range(concurrency):
        tid = f"{base_id}-t{idx + 1}"
        t = threading.Thread(
            target=_worker_thread_loop,
            args=(tid,),
            kwargs={"run_cleanup": idx == 0},
            name=tid,
            daemon=False,
        )
        t.start()
        threads.append(t)

    for t in threads:
        while t.is_alive():
            t.join(timeout=1.0)

    logger.info("Worker %s stopped cleanly.", base_id)


if __name__ == "__main__":
    main()
