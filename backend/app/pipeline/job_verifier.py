"""Whole-document human-eye visual AI verification pass with bounded auto-retry.

After all pages of a job finish:
1. Export a real temporary ``.docx`` (OMML) via ``export_docx()``.
2. Render that ``.docx`` to real page PNGs using LibreOffice headless + PyMuPDF
   so the Verifier AI sees *exactly* what a human sees in Microsoft Word
   (actual equations, tables, figures, Vietnamese typography, raw LaTeX leaks,
   missing glyphs, broken layouts).
3. Compare original page images against the rendered Word page images.
   - Minor layout/spacing/line-wrap differences are ignored.
   - Only genuine ``critical`` anomalies (raw LaTeX leaks, garbled glyphs,
     missing questions/tables/figures, broken formulas) trigger automatic
     self-healing: the affected page is re-enqueued with targeted
     ``retry_feedback`` (up to ``MAX_AUTO_RETRIES_PER_PAGE`` attempts).
"""
from __future__ import annotations

import json
import logging
import re
import shutil
import subprocess
import tempfile
import uuid
from pathlib import Path
from typing import Any

import fitz  # PyMuPDF
from sqlalchemy import and_, select
from sqlalchemy.orm import Session

from ..ai.client import AICallTelemetry, AIClient
from ..ai.prompts import system_prompt
from ..config import Settings, get_settings
from ..models import Asset, Job, Page, Task, utcnow
from ..repositories.jobs import get_job_pages, get_latest_ir, recompute_job_status
from ..repositories.tasks import enqueue_task
from ..repositories.users import record_ai_call
from ..schemas import PageIR, TextRun
from ..services.export_docx import export_docx
from ..services.storage import safe_resolve

logger = logging.getLogger(__name__)

MAX_AUTO_RETRIES_PER_PAGE = 2

_RAW_LATEX_LEAK_RE = re.compile(
    r"\\(?:frac|dfrac|tfrac|sqrt|Delta|mathrel|mathrm|mathbf|mathit|left|right|vdots|square|cdot|times|leq|geq|leqslant|geqslant|neq|approx|angle|sim|Rightarrow|Leftrightarrow|infty|sum|int|lim|text)\b"
)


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
            item["table_preview"] = b.table_html[:500]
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


def _load_regions_meta(page: Page) -> dict[str, Any]:
    if not page.regions_json:
        return {}
    try:
        data = json.loads(page.regions_json)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _render_docx_to_images(
    docx_path: Path,
    work_dir: Path,
    *,
    dpi: int = 140,
) -> tuple[list[Path], list[str]]:
    """Convert a .docx file to PDF via headless LibreOffice, then render PNG pages.

    Returns ``(png_paths, raw_latex_leaks_per_page)``.
    Uses an isolated LibreOffice user profile so concurrent workers never lock.
    """
    soffice = shutil.which("soffice") or shutil.which("libreoffice")
    if not soffice:
        logger.warning("LibreOffice (soffice) not found; skipping rendered DOCX visual preview.")
        return [], []

    profile_dir = work_dir / f"lo-profile-{uuid.uuid4().hex[:8]}"
    profile_dir.mkdir(parents=True, exist_ok=True)
    pdf_out_dir = work_dir / "pdf"
    pdf_out_dir.mkdir(parents=True, exist_ok=True)

    cmd = [
        soffice,
        "--headless",
        "--nologo",
        "--nodefault",
        "--nofirststartwizard",
        f"-env:UserInstallation=file://{profile_dir.as_posix()}",
        "--convert-to",
        "pdf",
        "--outdir",
        str(pdf_out_dir),
        str(docx_path),
    ]
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=90,
            check=False,
        )
    except Exception as exc:
        logger.warning("LibreOffice headless conversion failed: %s", exc)
        return [], []

    pdf_path = pdf_out_dir / f"{docx_path.stem}.pdf"
    if proc.returncode != 0 or not pdf_path.is_file():
        logger.warning(
            "LibreOffice did not produce PDF (rc=%s): %s",
            proc.returncode,
            (proc.stderr or proc.stdout or "")[:300],
        )
        return [], []

    png_paths: list[Path] = []
    leaks: list[str] = []
    zoom = dpi / 72.0
    mat = fitz.Matrix(zoom, zoom)
    try:
        doc = fitz.open(str(pdf_path))
        try:
            for idx in range(len(doc)):
                pg = doc[idx]
                pix = pg.get_pixmap(matrix=mat, alpha=False)
                out_png = work_dir / f"rendered_word_page_{idx + 1}.png"
                pix.save(str(out_png))
                png_paths.append(out_png)

                txt = pg.get_text("text") or ""
                found = sorted(set(_RAW_LATEX_LEAK_RE.findall(txt)))
                if found:
                    leaks.append(f"Trang Word {idx + 1}: lộ mã thô {', '.join(found[:6])}")
        finally:
            doc.close()
    except Exception as exc:
        logger.warning("Failed to rasterize rendered DOCX PDF: %s", exc)
        return [], []

    return png_paths, leaks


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
    allow_auto_retry: bool = True,
) -> dict[str, Any]:
    """Export real DOCX, render to human-eye PNGs, verify against originals, and auto-retry critical issues."""
    s = settings or get_settings()
    pages = get_job_pages(db, job.id)
    summaries: list[dict[str, Any]] = []
    orig_images: list[tuple[int, Path]] = []

    for p in pages:
        latest = get_latest_ir(db, p.id)
        if latest is not None:
            try:
                ir = PageIR.model_validate_json(latest.ir_json)
                summaries.append(_summarize_page_ir(ir))
            except Exception:
                summaries.append({"page_index": p.page_index, "error": "IR không đọc được"})
        else:
            summaries.append({"page_index": p.page_index, "block_count": 0, "status": p.status})

        if p.image_path:
            try:
                img_path = safe_resolve(p.image_path, s)
                if img_path.is_file():
                    orig_images.append((p.page_index, img_path))
            except Exception:
                pass

    telemetry: list[AICallTelemetry] = []
    client = ai_client or AIClient(s, on_call=telemetry.append)
    prompt_ver, sys_prompt = system_prompt("whole_doc_review", mode=job.mode)

    visual_mode = False
    rendered_word_count = 0
    detected_latex_leaks: list[str] = []
    all_page_issues: list[dict[str, Any]] = []
    summary_parts: list[str] = []
    model_used = "mock-verifier"

    with tempfile.TemporaryDirectory(prefix="exam2word-qc-") as tmp_str:
        tmp_dir = Path(tmp_str)
        rendered_images: list[Path] = []

        if not s.ai_mock and pages:
            try:
                ir_pages: list[PageIR] = []
                for p in pages:
                    latest = get_latest_ir(db, p.id)
                    if latest is not None:
                        ir_pages.append(PageIR.model_validate_json(latest.ir_json))
                if ir_pages:
                    asset_rows = db.scalars(select(Asset).where(Asset.job_id == job.id)).all()
                    asset_paths = {}
                    for a in asset_rows:
                        try:
                            ap = safe_resolve(a.path, s)
                            if ap.is_file():
                                asset_paths[a.id] = ap
                        except Exception:
                            continue
                    docx_tmp = tmp_dir / "preview_check.docx"
                    export_docx(
                        ir_pages,
                        docx_tmp,
                        standard="omml",
                        title=job.title,
                        asset_paths=asset_paths,
                        verify=False,
                        render_backend=s.render_backend,
                    )
                    rendered_images, detected_latex_leaks = _render_docx_to_images(docx_tmp, tmp_dir)
                    rendered_word_count = len(rendered_images)
                    visual_mode = rendered_word_count > 0
            except Exception as exc:
                logger.warning("Visual DOCX render skipped for job_id=%s: %s", job.id, exc)

        if s.ai_mock:
            summary_parts.append(
                f"Đã đối chiếu tổng thể {len(pages)} trang với bản gốc (chế độ giả lập)."
            )
        else:
            # Batch into chunks of up to 5 original pages so every page of long exams is checked
            chunk_size = 5
            total_orig = len(orig_images)
            if total_orig == 0:
                chunks = [([], rendered_images[:6], summaries)]
            else:
                chunks = []
                for start in range(0, total_orig, chunk_size):
                    end = min(total_orig, start + chunk_size)
                    orig_slice = orig_images[start:end]
                    idx_set = {pidx for pidx, _ in orig_slice}
                    sum_slice = [sm for sm in summaries if sm.get("page_index") in idx_set]
                    if rendered_images:
                        # Map original slice proportionally onto rendered Word pages with 1-page overlap
                        ratio = len(rendered_images) / max(1, total_orig)
                        r_start = max(0, int(start * ratio) - (1 if start > 0 else 0))
                        r_end = min(len(rendered_images), int(end * ratio + 1.5))
                        r_slice = rendered_images[r_start:max(r_start + 1, r_end)][:7]
                    else:
                        r_slice = []
                    chunks.append((orig_slice, r_slice, sum_slice))

            for c_idx, (orig_slice, r_slice, sum_slice) in enumerate(chunks):
                batch_images = [p for _, p in orig_slice] + list(r_slice)
                orig_nums = [pidx + 1 for pidx, _ in orig_slice]
                leak_note = ""
                if detected_latex_leaks:
                    leak_note = (
                        "\nCẢNH BÁO TỰ ĐỘNG TỪ BẢN WORD RENDER (hãy kiểm tra kỹ trên ảnh Word):\n- "
                        + "\n- ".join(detected_latex_leaks)
                    )

                if r_slice:
                    user_msg = (
                        f"Tài liệu '{job.title}' (phần {c_idx + 1}/{len(chunks)}).\n"
                        f"- {len(orig_slice)} ảnh ĐẦU TIÊN là ẢNH GỐC các trang: {orig_nums}.\n"
                        f"- {len(r_slice)} ảnh TIẾP THEO là ẢNH CHỤP BẢN WORD (.docx) THẬT đã xuất ra để đối chiếu bằng mắt người.\n"
                        f"{leak_note}\n"
                        "Tóm tắt IR các trang này:\n"
                        + json.dumps(sum_slice, ensure_ascii=False)[:18000]
                    )
                else:
                    user_msg = (
                        f"Tài liệu '{job.title}' (phần {c_idx + 1}/{len(chunks)}), các trang gốc: {orig_nums}.\n"
                        "Ảnh đính kèm là ảnh gốc; hãy đối chiếu với tóm tắt nội dung trích xuất:\n"
                        + json.dumps(sum_slice, ensure_ascii=False)[:22000]
                    )

                resp = client.call_json(
                    role="verifier",
                    system_prompt=sys_prompt,
                    user_text=user_msg,
                    images=batch_images,
                    mode=job.mode,
                    max_edge=1280,
                    task_id=task_id,
                    job_id=job.id,
                )
                model_used = resp.model
                data = resp.data or {}
                sv = str(data.get("summary_vi") or "").strip()
                if sv:
                    summary_parts.append(sv)
                for iss in data.get("page_issues") or []:
                    if isinstance(iss, dict):
                        all_page_issues.append(iss)

    for rec in telemetry:
        record_ai_call(
            db,
            role="whole_doc_review",
            model=rec.model,
            prompt_version=prompt_ver,
            input_tokens=rec.input_tokens,
            output_tokens=rec.output_tokens,
            cost_vnd=rec.cost_vnd,
            latency_ms=rec.latency_ms,
            status=rec.status,
            error=rec.error,
            task_id=task_id,
            job_id=job.id,
        )

    pages_by_idx = {p.page_index: p for p in pages}
    clean_issues: list[dict[str, Any]] = []
    critical_pages: dict[int, list[str]] = {}

    for iss in all_page_issues:
        pidx = iss.get("page_index")
        reason = str(iss.get("reason") or "").strip()
        fix_hint = str(iss.get("fix_hint") or reason).strip()
        sev = str(iss.get("severity") or "minor").lower()
        if sev == "high":
            sev = "critical"
        if isinstance(pidx, int) and reason:
            clean_issues.append(
                {
                    "page_index": pidx,
                    "reason": reason,
                    "severity": sev,
                    "fix_hint": fix_hint,
                }
            )
            if sev == "critical" and pidx in pages_by_idx:
                critical_pages.setdefault(pidx, []).append(fix_hint)

    # Also auto-retry failed pages if within budget
    for p in pages:
        if p.status == "failed":
            critical_pages.setdefault(p.page_index, []).append(
                p.error_message or "Trang bị lỗi ở lần xử lý trước, cần đọc lại đầy đủ."
            )

    auto_retried_pages: list[int] = []
    if allow_auto_retry and not s.ai_mock and critical_pages:
        for pidx, hints in sorted(critical_pages.items()):
            target_p = pages_by_idx.get(pidx)
            if target_p is None:
                continue
            meta = _load_regions_meta(target_p)
            retries_done = int(meta.get("auto_retry_count") or 0)
            if retries_done < MAX_AUTO_RETRIES_PER_PAGE:
                existing_task = db.scalar(
                    select(Task).where(
                        Task.job_id == job.id,
                        Task.page_id == target_p.id,
                        Task.kind == "process_page",
                        Task.status.in_(["queued", "running"]),
                    )
                )
                if existing_task is None:
                    meta["auto_retry_count"] = retries_done + 1
                    meta["retry_feedback"] = " ; ".join(hints)[:1000]
                    target_p.regions_json = json.dumps(meta, ensure_ascii=False)
                    target_p.status = "pending"
                    target_p.error_message = None
                    enqueue_task(
                        db,
                        kind="process_page",
                        job_id=job.id,
                        page_id=target_p.id,
                        priority=max(0, 1000 - target_p.page_index),
                    )
                    auto_retried_pages.append(pidx)
                    logger.info(
                        "Auto-retrying job_id=%s page=%d (attempt %d/%d) due to visual QC: %s",
                        job.id,
                        pidx,
                        retries_done + 1,
                        MAX_AUTO_RETRIES_PER_PAGE,
                        meta["retry_feedback"][:200],
                    )
            else:
                if target_p.status == "completed":
                    target_p.status = "needs_review"
                    target_p.review_count = max(1, target_p.review_count)

    # Mark remaining critical pages when auto-retry is disabled
    if not allow_auto_retry:
        for pidx in critical_pages:
            target_p = pages_by_idx.get(pidx)
            if target_p is not None and target_p.status == "completed":
                target_p.status = "needs_review"
                target_p.review_count = max(1, target_p.review_count)

    summary_vi = " ".join(summary_parts).strip() or (
        "Đã đối chiếu trực quan toàn bộ bản Word với bản gốc."
    )
    if auto_retried_pages:
        page_nums_str = ", ".join(str(i + 1) for i in auto_retried_pages)
        summary_vi += f" Hệ thống đã tự động chạy lại trang {page_nums_str} để khắc phục bất thường phát hiện được."

    report_status = "ok"
    if auto_retried_pages:
        report_status = "retrying"
    elif any(iss.get("severity") == "critical" for iss in clean_issues):
        report_status = "needs_review"

    report = {
        "status": report_status,
        "summary_vi": summary_vi,
        "page_issues": clean_issues,
        "auto_retried_pages": auto_retried_pages,
        "visual_mode": visual_mode,
        "rendered_word_pages": rendered_word_count,
        "detected_latex_leaks": detected_latex_leaks,
        "model": model_used,
        "checked_at": utcnow().isoformat(),
    }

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
    logger.info(
        "Completed visual AI review for job_id=%s visual=%s issues=%d auto_retried=%s",
        job.id,
        visual_mode,
        len(clean_issues),
        auto_retried_pages,
    )
    return report
