"""Multi-role page processing pipeline (spec §10.1, §10.2, §10.3).

Stages:
1. Planner / Triage: classify page, suggest mode, list hard regions, enforce budget cap.
2. Extractor: transcribe full page into IR blocks.
3. Specialist + Adjudicator: independent crop read on hard regions; adjudicate conflicts.
4. Figure crop & border cleanliness check (§20.5).
5. Hard checks (§10.1 #6, §20.6).
6. Verifier (reverse-critique): render a lightweight Pillow preview of the IR, compare
   against the original page image, keep only issues with valid bbox.
7. Persist verified IR version + update page and job statuses.
"""
from __future__ import annotations

import json
import logging
import re
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw
from sqlalchemy.orm import Session

from ..ai.client import AICallTelemetry, AIClient
from ..ai.figure import crop_and_enhance_figure
from ..ai.prompts import system_prompt
from ..config import Settings, get_settings
from ..models import Asset, Job, Page
from ..repositories.jobs import append_ir_version, recompute_job_status
from ..repositories.users import record_ai_call
from ..schemas import Block, Figure, MathRun, PageIR, Provenance, TextRun, normalize_page_ir_latex
from ..services.storage import allocate_path, safe_resolve
from .checks import _bbox_iou, run_hard_checks

logger = logging.getLogger(__name__)


def _render_ir_preview_pillow(ir: PageIR, width: int, height: int) -> Image.Image:
    """Render a lightweight block-by-block Pillow preview for the Verifier (§10.1 #7).

    Chosen over headless Chromium as the zero-dependency default (spec §10.1 #7:
    "chọn cách ít phụ thuộc nhất và ghi rõ").
    """
    w = max(400, min(width, 1600))
    h = max(500, min(height, 2200))
    canvas = Image.new("RGB", (w, h), (255, 255, 255))
    draw = ImageDraw.Draw(canvas)

    for b in ir.blocks:
        x0 = int(b.bbox[0] * w)
        y0 = int(b.bbox[1] * h)
        x1 = int(b.bbox[2] * w)
        y1 = int(b.bbox[3] * h)
        draw.rectangle([x0, y0, max(x0 + 2, x1), max(y0 + 2, y1)], outline=(200, 200, 200), width=1)
        lines: list[str] = []
        run_text = "".join(
            (r.s if isinstance(r, TextRun) else f"[{r.latex}]") for r in b.runs
        )
        if run_text:
            lines.append(run_text)
        for ch in b.choices:
            ct = "".join((r.s if isinstance(r, TextRun) else f"[{r.latex}]") for r in ch.runs)
            lines.append(f"{ch.label} {ct}")
        if b.table_html:
            lines.append("[BẢNG]")
        if b.figure:
            lines.append("[HÌNH VẼ]")
        ty = y0 + 4
        for line in lines[:8]:
            draw.text((x0 + 4, ty), line[:120], fill=(20, 20, 20))
            ty += 16
    return canvas


def _crop_region(page_img_path: Path, bbox: list[float]) -> Image.Image:
    with Image.open(page_img_path) as img:
        rgb = img.convert("RGB")
        w, h = rgb.size
        x0 = max(0, min(w - 1, int(bbox[0] * w)))
        y0 = max(0, min(h - 1, int(bbox[1] * h)))
        x1 = max(x0 + 1, min(w, int(bbox[2] * w)))
        y1 = max(y0 + 1, min(h, int(bbox[3] * h)))
        return rgb.crop((x0, y0, x1, y1))


_WATERMARK_RE = re.compile(
    r"(?:"
    r"\b20\d{2}[-/]\d{1,2}[-/]\d{1,2}\b"
    r"|\b\d{1,2}[-/]\d{1,2}[-/]20\d{2}\b"
    r"|(?:https?://|www\.)\S+"
    r"|\b(?:tailieuchuan|vietjack|loigiaihay|olm|vndoc|hocmai|toanmath|shot\s+on|redmi|iphone|samsung|aymanhpro)\b"
    r")",
    re.IGNORECASE,
)


def _strip_watermark_blocks(ir: PageIR) -> PageIR:
    """Drop obvious camera timestamps / uploader watermarks in page margins."""
    kept: list[Block] = []
    for b in ir.blocks:
        txt = _block_signature(b)
        in_margin = b.bbox[1] >= 0.88 or b.bbox[3] <= 0.08
        is_short_wm = len(txt) <= 50 and bool(_WATERMARK_RE.search(txt))
        if is_short_wm and (in_margin or b.type in {"footer", "unknown", "paragraph"}):
            # Keep genuine exam date/school headers like "NĂM HỌC 2025 - 2026"
            if not re.search(r"(?:NĂM HỌC|ĐỀ THI|HẾT|TRANG|CÂU|BÀI)", txt, re.IGNORECASE):
                logger.info("Stripped likely watermark block id=%s", b.id)
                continue
        kept.append(b)
    return ir.model_copy(update={"blocks": kept})


_ALLOWED_BLOCK_KEYS = {
    "id",
    "type",
    "bbox",
    "confidence",
    "needs_review",
    "review_reason",
    "runs",
    "choices",
    "choice_layout",
    "align",
    "table_html",
    "figure",
    "provenance",
}
_ALLOWED_TEXT_RUN_KEYS = {"t", "s", "bold", "italic", "underline"}
_ALLOWED_MATH_RUN_KEYS = {"t", "latex", "display"}
_ALLOWED_FIGURE_KEYS = {"asset_id", "redraw_asset_id", "redraw_status", "caption_runs"}


def _clean_runs(raw_runs: Any) -> list[dict[str, Any]]:
    if not isinstance(raw_runs, list):
        return []
    out: list[dict[str, Any]] = []
    for r in raw_runs:
        if not isinstance(r, dict):
            continue
        kind = r.get("t")
        if kind is None:
            kind = "math" if "latex" in r else "text"
        if kind == "math":
            latex = str(r.get("latex") or "").strip()
            if not latex:
                continue
            item = {k: v for k, v in r.items() if k in _ALLOWED_MATH_RUN_KEYS}
            item["t"] = "math"
            item["latex"] = latex
            out.append(item)
        else:
            item = {k: v for k, v in r.items() if k in _ALLOWED_TEXT_RUN_KEYS}
            item["t"] = "text"
            item["s"] = str(r.get("s") or "")
            out.append(item)
    return out


def normalize_raw_ai_blocks(raw_blocks: Any, default_prov: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """Sanitize raw AI block dicts so stray keys (e.g. italic on MathRun, asset_id on Block) never crash PageIR."""
    if not isinstance(raw_blocks, list):
        return []
    cleaned: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for idx, rb in enumerate(raw_blocks):
        if not isinstance(rb, dict):
            continue
        b = dict(rb)

        # Promote stray figure keys accidentally placed at block top level into b["figure"]
        if any(k in b for k in ("asset_id", "caption_runs", "redraw_asset_id", "redraw_status")):
            fig = dict(b.get("figure") or {}) if isinstance(b.get("figure"), dict) else {}
            for fk in ("asset_id", "caption_runs", "redraw_asset_id", "redraw_status"):
                if fk in b:
                    fig.setdefault(fk, b.pop(fk))
            if b.get("type") == "figure":
                b["figure"] = fig

        # Keep only allowed Block keys
        b = {k: v for k, v in b.items() if k in _ALLOWED_BLOCK_KEYS}

        # Deduplicate / fill id
        bid = str(b.get("id") or f"b{idx + 1}").strip() or f"b{idx + 1}"
        if bid in seen_ids:
            bid = f"{bid}_{idx + 1}"
        seen_ids.add(bid)
        b["id"] = bid

        # Clean runs
        if "runs" in b:
            b["runs"] = _clean_runs(b["runs"])

        # Clean choices
        if isinstance(b.get("choices"), list):
            new_choices = []
            for ch in b["choices"]:
                if isinstance(ch, dict) and str(ch.get("label") or "").strip():
                    new_choices.append(
                        {
                            "label": str(ch["label"]).strip(),
                            "runs": _clean_runs(ch.get("runs")),
                        }
                    )
            b["choices"] = new_choices

        # Clean figure dict
        if isinstance(b.get("figure"), dict):
            fig = {k: v for k, v in b["figure"].items() if k in _ALLOWED_FIGURE_KEYS}
            fig.setdefault("asset_id", "")
            if "caption_runs" in fig:
                fig["caption_runs"] = _clean_runs(fig["caption_runs"])
            b["figure"] = fig

        # Default provenance
        if default_prov is not None and not b.get("provenance"):
            b["provenance"] = dict(default_prov)

        # Ensure needs_review=True has a reason
        if b.get("needs_review") and not str(b.get("review_reason") or "").strip():
            b["review_reason"] = "Máy chưa đọc chắc phần này, thầy/cô xem lại giúp"

        cleaned.append(b)
    return cleaned


def _block_signature(block: Block) -> str:
    parts = [(r.s if isinstance(r, TextRun) else r.latex) for r in block.runs]
    for c in block.choices:
        parts.append(c.label)
        parts.extend((r.s if isinstance(r, TextRun) else r.latex) for r in c.runs)
    return " ".join(parts).strip()


def process_page(
    db: Session,
    job: Job,
    page: Page,
    *,
    task_id: str | None = None,
    settings: Settings | None = None,
    ai_client: AIClient | None = None,
) -> PageIR:
    """Run the full multi-role AI pipeline on a single page and persist IR."""
    s = settings or get_settings()
    if not page.image_path:
        raise RuntimeError("Trang chưa có ảnh để xử lý.")
    page_img_path = safe_resolve(page.image_path, s)

    # Collect telemetry in memory during network calls, flush in short DB transactions.
    pending_telemetry: list[AICallTelemetry] = []
    client = ai_client or AIClient(s, on_call=pending_telemetry.append)

    def _flush_telemetry() -> None:
        if not pending_telemetry:
            return
        for rec in pending_telemetry:
            record_ai_call(
                db,
                role=rec.role,
                model=rec.model,
                prompt_version=rec.prompt_version,
                input_tokens=rec.input_tokens,
                output_tokens=rec.output_tokens,
                cost_vnd=rec.cost_vnd,
                latency_ms=rec.latency_ms,
                status=rec.status,
                error=rec.error,
                task_id=rec.task_id or task_id,
                job_id=rec.job_id or job.id,
            )
        pending_telemetry.clear()
        db.commit()

    # Step 1: Planner / Triage (skip on explicit clean_exam to save latency & AI calls)
    if job.mode == "clean_exam" and not s.ai_mock:
        plan: dict[str, Any] = {
            "page_type": "exam",
            "mode_suggestion": "clean_exam",
            "ink_regions": [],
            "needs_specialist": [],
        }
        effective_mode = "clean_exam"
        spent_vnd = 0.0
    else:
        _p_ver, p_sys = system_prompt("planner", mode=job.mode)
        plan_resp = client.call_json(
            role="planner",
            system_prompt=p_sys,
            user_text=f"Phân loại trang {page.page_index + 1}. Chế độ người dùng chọn: {job.mode}.",
            images=[page_img_path],
            mode=job.mode,
            task_id=task_id,
            job_id=job.id,
        )
        _flush_telemetry()
        plan = plan_resp.data
        effective_mode = job.mode
        if effective_mode == "auto":
            suggested = str(plan.get("mode_suggestion") or "clean_exam")
            effective_mode = suggested if suggested in {"clean_exam", "restore_clean", "handwriting"} else "clean_exam"
        spent_vnd = sum(r.cost_vnd for r in plan_resp.telemetry)

    # Preserve auto-retry counters & visual QC feedback from previous verification pass
    prev_meta: dict[str, Any] = {}
    if page.regions_json:
        try:
            loaded = json.loads(page.regions_json)
            if isinstance(loaded, dict):
                prev_meta = loaded
        except Exception:
            prev_meta = {}
    retry_feedback = str(prev_meta.get("retry_feedback") or "").strip()
    auto_retry_count = int(prev_meta.get("auto_retry_count") or 0)

    ink_regions = plan.get("ink_regions") or []
    specialist_regions = (plan.get("needs_specialist") or [])[:2]
    page.regions_json = json.dumps(
        {
            "page_type": plan.get("page_type", "exam"),
            "effective_mode": effective_mode,
            "ink_regions": ink_regions,
            "needs_specialist": specialist_regions,
            "auto_retry_count": auto_retry_count,
            "retry_feedback": retry_feedback,
        },
        ensure_ascii=False,
    )
    db.commit()

    # Check internal page budget cap (§10.3)
    budget_exceeded = spent_vnd >= s.ai_page_budget_vnd

    # Step 2: Extractor
    ext_ver, ext_sys = system_prompt("extractor", mode=effective_mode)
    ext_user = f"Chép toàn bộ nội dung trang {page.page_index + 1} thành JSON theo schema."
    if retry_feedback:
        ext_user += (
            "\n\nLƯU Ý QUAN TRỌNG (TỰ SỬA LỖI TỪ KIỂM TRA THỊ GIÁC LẦN TRƯỚC):\n"
            f"Bản Word xuất ra lần trước bị phát hiện bất thường: {retry_feedback}\n"
            "Hãy đọc lại thật kỹ ảnh gốc, khắc phục triệt để lỗi trên (đảm bảo mọi công thức toán đặt trong math run LaTeX hợp lệ, không sót ký tự thô, không thiếu câu/hình/bảng)."
        )
    if page.text_layer:
        ext_user += (
            "\nGợi ý lớp chữ PDF (chỉ tham khảo chữ thường, luôn tin ảnh gốc với công thức toán):\n"
            + page.text_layer[:3000]
        )
    ext_resp = client.call_json(
        role="extractor",
        system_prompt=ext_sys,
        user_text=ext_user,
        images=[page_img_path],
        mode=effective_mode,
        task_id=task_id,
        job_id=job.id,
    )
    _flush_telemetry()
    spent_vnd += sum(r.cost_vnd for r in ext_resp.telemetry)

    raw_blocks = ext_resp.data.get("blocks") or ext_resp.data.get("_blocks_") or []
    # Never accept an empty block list on a non-blank page: retry once with explicit hint.
    if not raw_blocks and str(plan.get("page_type") or "exam") != "blank":
        logger.warning(
            "Extractor returned 0 blocks on non-blank page (job_id=%s page=%d); retrying once.",
            job.id,
            page.page_index,
        )
        retry_resp = client.call_json(
            role="extractor",
            system_prompt=ext_sys,
            user_text=(
                f"Trang {page.page_index + 1} có nội dung đề thi (KHÔNG phải trang trắng). "
                "Lần trước trả về blocks rỗng. Hãy đọc kỹ ảnh và trả về đầy đủ mảng \"blocks\" theo schema."
            ),
            images=[page_img_path],
            mode=effective_mode,
            task_id=task_id,
            job_id=job.id,
        )
        _flush_telemetry()
        spent_vnd += sum(r.cost_vnd for r in retry_resp.telemetry)
        raw_blocks = retry_resp.data.get("blocks") or retry_resp.data.get("_blocks_") or []
        if raw_blocks:
            ext_resp = retry_resp
        else:
            raise RuntimeError(
                "AI không tách được nội dung từ ảnh trang này (trả về 0 khối). Vui lòng bấm 'Chạy lại trang'."
            )

    size_pt = ext_resp.data.get("size_pt") or [595.0, 842.0]
    prov = Provenance(engine=ext_resp.model, prompt_version=ext_ver, task_id=task_id)
    cleaned_blocks = normalize_raw_ai_blocks(raw_blocks, prov.model_dump())

    ir = PageIR.model_validate(
        {
            "schema_version": 1,
            "page_index": page.page_index,
            "size_pt": size_pt,
            "mode": effective_mode,
            "blocks": cleaned_blocks,
        }
    )
    ir = normalize_page_ir_latex(ir)
    ir = _strip_watermark_blocks(ir)

    # Save initial machine IR version (never overwrite)
    append_ir_version(
        db,
        page_id=page.id,
        source="machine",
        ir_json=ir.model_dump_json(),
        created_by=None,
    )
    db.commit()

    # Step 3: Specialist + Adjudicator ONLY on hard modes (handwriting / restore_clean) or auto-retry
    run_specialist = (
        bool(specialist_regions)
        and spent_vnd < s.ai_page_budget_vnd
        and (s.ai_mock or effective_mode in {"restore_clean", "handwriting"} or bool(retry_feedback))
    )
    if run_specialist:
        _sp_ver, sp_sys = system_prompt("specialist", mode=effective_mode)
        _adj_ver, adj_sys = system_prompt("adjudicator", mode=effective_mode)
        for region_item in specialist_regions:
            if spent_vnd >= s.ai_page_budget_vnd:
                budget_exceeded = True
                break
            bbox = region_item.get("bbox") if isinstance(region_item, dict) else None
            if not (isinstance(bbox, list) and len(bbox) == 4):
                continue
            crop_img = _crop_region(page_img_path, bbox)
            sp_resp = client.call_json(
                role="specialist",
                system_prompt=sp_sys,
                user_text="Đọc độc lập vùng ảnh crop này thành JSON blocks.",
                images=[crop_img],
                mode=effective_mode,
                max_edge=2560,
                task_id=task_id,
                job_id=job.id,
            )
            _flush_telemetry()
            spent_vnd += sum(r.cost_vnd for r in sp_resp.telemetry)
            sp_blocks_raw = sp_resp.data.get("blocks") or []
            if not sp_blocks_raw:
                continue

            # Find overlapping extractor block
            target_idx = None
            best_iou = 0.0
            for idx, b in enumerate(ir.blocks):
                iou = _bbox_iou(b.bbox, bbox)
                if iou > best_iou:
                    best_iou = iou
                    target_idx = idx
            if target_idx is None or best_iou < 0.15:
                continue

            orig_block = ir.blocks[target_idx]
            try:
                norm_sp = normalize_raw_ai_blocks(sp_blocks_raw[:1], prov.model_dump())
                if not norm_sp:
                    continue
                sp_block = Block.model_validate(norm_sp[0])
            except Exception:
                continue

            # Safety guard: NEVER let a partial sub-crop overwrite and truncate a full block.
            orig_sig = _block_signature(orig_block)
            sp_sig = _block_signature(sp_block)
            if best_iou < 0.70 or (len(orig_sig) > 20 and len(sp_sig) < 0.75 * len(orig_sig)):
                continue

            if orig_sig != sp_sig:
                adj_resp = client.call_json(
                    role="adjudicator",
                    system_prompt=adj_sys,
                    user_text=(
                        "So sánh hai bản đọc cho vùng ảnh này:\n"
                        f"Bản A: {orig_block.model_dump_json()}\n"
                        f"Bản B: {sp_block.model_dump_json()}"
                    ),
                    images=[crop_img],
                    mode=effective_mode,
                    task_id=task_id,
                    job_id=job.id,
                )
                _flush_telemetry()
                spent_vnd += sum(r.cost_vnd for r in adj_resp.telemetry)
                choice = str(adj_resp.data.get("choice") or "needs_review").upper()
                if choice == "B":
                    sp_block.id = orig_block.id
                    sp_block.bbox = orig_block.bbox
                    ir.blocks[target_idx] = sp_block
                elif choice != "A":
                    orig_block.needs_review = True
                    orig_block.review_reason = "Hai lần đọc khác nhau"

    # Step 4: Figure crop + border cleanliness check (§20.5)
    for b in ir.blocks:
        if b.type == "figure":
            crop_abs, crop_rel = allocate_path(
                "assets", job.id, ".png", prefix=f"fig_p{page.page_index}_{b.id}_", settings=s
            )
            _, border_dirty, warn_reason = crop_and_enhance_figure(page_img_path, b.bbox, crop_abs)
            asset = Asset(
                job_id=job.id,
                page_id=page.id,
                kind="figure_crop",
                path=crop_rel,
                mime="image/png",
                approved=True,
                meta_json=json.dumps({"block_id": b.id, "border_dirty": border_dirty}, ensure_ascii=False),
            )
            db.add(asset)
            db.flush()
            if b.figure is None:
                b.figure = Figure(asset_id=asset.id)
            else:
                b.figure.asset_id = asset.id
            if border_dirty and warn_reason:
                b.needs_review = True
                b.review_reason = warn_reason
    db.commit()

    # Step 5: Hard checks (§10.1 #6, §20.6)
    ir = run_hard_checks(ir, ink_regions=ink_regions)

    # Step 6: Per-page Verifier only on handwriting or mock mode; printed/scan exams are verified
    # holistically by whole_doc_review (LibreOffice visual render of real DOCX + auto-retry) to cut cost >60%.
    if spent_vnd < s.ai_page_budget_vnd and (s.ai_mock or effective_mode == "handwriting"):
        _ver_v, ver_sys = system_prompt("verifier", mode=effective_mode)
        ver_resp = client.call_json(
            role="verifier",
            system_prompt=ver_sys,
            user_text=(
                "Đối chiếu kỹ ẢNH GỐC với JSON bản chép toàn trang sau. "
                "Kiểm tra sót câu/dòng, cắt cụt chữ, watermark lọt vào, sai chính tả OCR, sai bold/italic, "
                "sai công thức hoặc công thức inline bị đặt display=true:\n"
                + ir.model_dump_json()[:18000]
            ),
            images=[page_img_path],
            mode=effective_mode,
            task_id=task_id,
            job_id=job.id,
        )
        _flush_telemetry()

        # Apply proofreader's corrected_blocks if provided and valid (preserving figure asset_ids).
        corrected_raw = ver_resp.data.get("corrected_blocks")
        if isinstance(corrected_raw, list) and len(corrected_raw) > 0:
            fig_assets_by_id = {
                b.id: b.figure.asset_id
                for b in ir.blocks
                if b.type == "figure" and b.figure and b.figure.asset_id
            }
            first_fig_asset = next(iter(fig_assets_by_id.values()), "")
            cleaned_corr = normalize_raw_ai_blocks(corrected_raw, prov.model_dump())
            for cb in cleaned_corr:
                if cb.get("type") == "figure":
                    fig = cb.get("figure") or {}
                    if isinstance(fig, dict) and not fig.get("asset_id"):
                        fig["asset_id"] = fig_assets_by_id.get(cb["id"], first_fig_asset)
                        cb["figure"] = fig
            try:
                candidate_ir = PageIR.model_validate(
                    {
                        "schema_version": 1,
                        "page_index": ir.page_index,
                        "size_pt": ir.size_pt,
                        "mode": ir.mode,
                        "blocks": cleaned_corr,
                    }
                )
                candidate_ir = normalize_page_ir_latex(candidate_ir)
                candidate_ir = _strip_watermark_blocks(candidate_ir)
                ir = run_hard_checks(candidate_ir, ink_regions=ink_regions)
                logger.info(
                    "Applied verifier proofread corrections for job_id=%s page=%d (blocks=%d)",
                    job.id,
                    page.page_index,
                    len(ir.blocks),
                )
            except Exception:
                logger.warning("Verifier corrected_blocks failed validation; keeping original IR.")

        issues = ver_resp.data.get("issues") or []
        for iss in issues:
            if not isinstance(iss, dict):
                continue
            ibbox = iss.get("bbox")
            if not (isinstance(ibbox, list) and len(ibbox) == 4):
                continue  # Only keep issues backed by bbox evidence (§10.1 #7)
            sev = str(iss.get("severity") or "medium").lower()
            if sev == "low" and isinstance(corrected_raw, list):
                continue
            for b in ir.blocks:
                if _bbox_iou(b.bbox, ibbox) > 0.15:
                    if not b.needs_review:
                        b.needs_review = True
                        b.review_reason = "Đối chiếu phát hiện khác ảnh gốc"
                    break
    else:
        budget_exceeded = True

    if budget_exceeded:
        logger.info("Page budget cap reached for job=%s page=%d; flagging low-confidence blocks", job.id, page.page_index)
        for b in ir.blocks:
            if b.confidence < 0.85 and not b.needs_review:
                b.needs_review = True
                b.review_reason = "Chưa kiểm chứng đầy đủ, thầy/cô xem lại giúp"

    # Step 7: Persist verified IR and update page/job status
    ir = PageIR.model_validate(ir.model_dump())
    append_ir_version(
        db,
        page_id=page.id,
        source="verified",
        ir_json=ir.model_dump_json(),
        created_by=None,
    )
    review_cnt = sum(1 for b in ir.blocks if b.needs_review)
    page.review_count = review_cnt
    page.status = "needs_review" if review_cnt > 0 else "completed"
    page.error_message = None
    recompute_job_status(db, job)
    db.commit()
    return ir
