"""Whole-document final AI verification pass (runs after all pages complete)."""
from __future__ import annotations

import json
import logging
from typing import Any

from sqlalchemy import and_, select
from sqlalchemy.orm import Session

from ..ai.client import AICallTelemetry, AIClient
from ..ai.prompts import system_prompt
from ..config import Settings, get_settings
from ..models import Asset, Job, utcnow
from ..repositories.jobs import get_job_pages, get_latest_ir, recompute_job_status
from ..repositories.users import record_ai_call
from ..schemas import MathRun, PageIR, TextRun
from ..services.storage import safe_resolve

logger = logging.getLogger(__name__)


def _summarize_page_ir(ir: PageIR) -> dict[str, Any]:
    blocks_brief: list[dict[str, Any]] = []
    for b in ir.blocks:
        txt = "".join(
            (r.s if isinstance(r, TextRun) else f"${r.latex}$") for r in b.runs
        ).strip()
        item: dict[str, Any] = {"id": b.id, "type": b.type}
        if txt:
            item["text"] = txt[:320]
        if b.table_html:
            item["table_preview"] = b.table_html[:600]
        if b.type == "figure":
            item["has_figure"] = True
        if b.needs_review:
            item["needs_review"] = True
            item["review_reason"] = b.review_reason
        blocks_brief.append(item)
    return {
        "page_index": ir.page_index,
        "block_count": len(ir.blocks),
        "formula_count": ir.formula_count(),
        "blocks": blocks_brief,
    }


def get_job_review_report(db: Session, job_id: str) -> dict[str, Any] | None:
    row = db.scalar(
        select(Asset)
        .where(and_(Asset.job_id == job_id, Asset.kind == "job_review_report"))
        .order_by(Asset.created_at.desc())
        .limit(1)
    )
    if row is None or not row.meta_json:
        return None
    try:
        return json.loads(row.meta_json)
    except Exception:
        return None


def verify_whole_job(
    db: Session,
    job: Job,
    *,
    task_id: str | None = None,
    settings: Settings | None = None,
    ai_client: AIClient | None = None,
) -> dict[str, Any]:
    """Compare all extracted pages holistically against the original page images."""
    s = settings or get_settings()
    pages = get_job_pages(db, job.id)
    summaries: list[dict[str, Any]] = []
    images = []

    for p in pages:
        latest = get_latest_ir(db, p.id)
        if latest is not None:
            try:
                ir = PageIR.model_validate_json(latest.ir_json)
                summaries.append(_summarize_page_ir(ir))
            except Exception:
                summaries.append({"page_index": p.page_index, "error": "IR không đọc được"})
        else:
            summaries.append({"page_index": p.page_index, "block_count": 0})

        if p.image_path and len(images) < 8:
            try:
                img_path = safe_resolve(p.image_path, s)
                if img_path.is_file():
                    images.append(img_path)
            except Exception:
                pass

    telemetry: list[AICallTelemetry] = []
    client = ai_client or AIClient(s, on_call=telemetry.append)
    _ver, sys_prompt = system_prompt("whole_doc_review", mode=job.mode)

    if s.ai_mock:
        report_data = {
            "status": "ok",
            "summary_vi": f"Đã đối chiếu tổng thể {len(pages)} trang với bản gốc (chế độ giả lập).",
            "page_issues": [],
        }
        model_used = "mock-verifier"
    else:
        user_msg = (
            f"Tài liệu '{job.title}' gồm {len(pages)} trang. "
            "Dưới đây là ảnh gốc các trang (theo thứ tự trang 1..N) và tóm tắt nội dung đã trích xuất:\n"
            + json.dumps(summaries, ensure_ascii=False)[:24000]
        )
        resp = client.call_json(
            role="verifier",
            system_prompt=sys_prompt,
            user_text=user_msg,
            images=images,
            mode=job.mode,
            max_edge=1024,
            task_id=task_id,
            job_id=job.id,
        )
        report_data = resp.data
        model_used = resp.model

    for rec in telemetry:
        record_ai_call(
            db,
            role="whole_doc_review",
            model=rec.model,
            prompt_version="whole-doc-v1",
            input_tokens=rec.input_tokens,
            output_tokens=rec.output_tokens,
            cost_vnd=rec.cost_vnd,
            latency_ms=rec.latency_ms,
            status=rec.status,
            error=rec.error,
            task_id=task_id,
            job_id=job.id,
        )

    page_issues = report_data.get("page_issues") or []
    clean_issues: list[dict[str, Any]] = []
    pages_by_idx = {p.page_index: p for p in pages}
    for iss in page_issues:
        if not isinstance(iss, dict):
            continue
        pidx = iss.get("page_index")
        reason = str(iss.get("reason") or "").strip()
        sev = str(iss.get("severity") or "medium").lower()
        if isinstance(pidx, int) and reason:
            clean_issues.append({"page_index": pidx, "reason": reason, "severity": sev})
            target_p = pages_by_idx.get(pidx)
            if target_p is not None and sev == "high" and target_p.status == "completed":
                target_p.status = "needs_review"
                target_p.review_count = max(1, target_p.review_count)

    report = {
        "status": str(report_data.get("status") or ("needs_review" if clean_issues else "ok")),
        "summary_vi": str(
            report_data.get("summary_vi")
            or "Đã hoàn tất kiểm tra tổng thể toàn bộ tài liệu so với bản gốc."
        ),
        "page_issues": clean_issues,
        "model": model_used,
        "checked_at": utcnow().isoformat(),
    }

    # Replace previous report asset for this job
    old_reports = db.scalars(
        select(Asset).where(and_(Asset.job_id == job.id, Asset.kind == "job_review_report"))
    ).all()
    for old in old_reports:
        db.delete(old)

    db.add(
        Asset(
            job_id=job.id,
            page_id=None,
            kind="job_review_report",
            path="",
            mime="application/json",
            approved=True,
            meta_json=json.dumps(report, ensure_ascii=False),
        )
    )
    recompute_job_status(db, job)
    db.commit()
    logger.info("Completed whole-document AI review for job_id=%s issues=%d", job.id, len(clean_issues))
    return report
