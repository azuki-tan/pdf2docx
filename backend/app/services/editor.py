"""Hot-fix editor services: save IR, reread block, redraw figure, figure decision (spec §9, §10.6)."""
from __future__ import annotations

import json

from sqlalchemy.orm import Session

from ..ai.client import AICallTelemetry, AIClient
from ..ai.figure import crop_and_enhance_figure, redraw_figure_with_ai
from ..ai.prompts import system_prompt
from ..config import Settings, get_settings
from ..models import Asset, Job, Page, User
from ..pipeline.page_pipeline import _crop_region, normalize_raw_ai_blocks
from ..repositories.jobs import append_ir_version, get_latest_ir, recompute_job_status
from ..repositories.users import record_ai_call
from ..schemas import Block, Figure, PageIR
from ..security import api_error
from .storage import allocate_path, safe_resolve


def save_teacher_ir(
    db: Session,
    *,
    job: Job,
    page: Page,
    ir_payload: dict,
    user: User,
) -> tuple[PageIR, int]:
    """Validate and append a new teacher-edited IR version (never overwrites history)."""
    try:
        ir = PageIR.model_validate(ir_payload)
    except Exception as exc:
        raise api_error(422, "INVALID_IR", f"Dữ liệu trang không hợp lệ: {exc}") from exc

    ver_row = append_ir_version(
        db,
        page_id=page.id,
        source="teacher",
        ir_json=ir.model_dump_json(),
        created_by=user.id,
    )
    review_cnt = sum(1 for b in ir.blocks if b.needs_review)
    page.review_count = review_cnt
    page.status = "needs_review" if review_cnt > 0 else "completed"
    recompute_job_status(db, job)
    db.commit()
    return ir, ver_row.version


def _load_page_ir_and_block(db: Session, page: Page, block_id: str) -> tuple[PageIR, int, Block]:
    latest = get_latest_ir(db, page.id)
    if latest is None:
        raise api_error(404, "IR_NOT_FOUND", "Trang chưa có dữ liệu nội dung.")
    ir = PageIR.model_validate_json(latest.ir_json)
    for idx, b in enumerate(ir.blocks):
        if b.id == block_id:
            return ir, idx, b
    raise api_error(404, "BLOCK_NOT_FOUND", "Không tìm thấy khối nội dung cần thao tác.")


def reread_block(
    db: Session,
    *,
    job: Job,
    page: Page,
    block_id: str,
    settings: Settings | None = None,
) -> dict:
    """Re-read a single block using the independent reread role; returns a proposal only."""
    s = settings or get_settings()
    if not page.image_path:
        raise api_error(400, "NO_PAGE_IMAGE", "Trang chưa có ảnh gốc để đọc lại.")
    _ir, _idx, block = _load_page_ir_and_block(db, page, block_id)
    page_img_path = safe_resolve(page.image_path, s)
    crop = _crop_region(page_img_path, block.bbox)

    telemetry: list[AICallTelemetry] = []
    client = AIClient(s, on_call=telemetry.append)
    _ver, sys_p = system_prompt("reread", mode=job.mode)
    resp = client.call_json(
        role="reread",
        system_prompt=sys_p,
        user_text="Đọc lại chính xác vùng ảnh này thành JSON blocks.",
        images=[crop],
        mode=job.mode,
        max_edge=2560,
        job_id=job.id,
    )
    for rec in telemetry:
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
            job_id=job.id,
        )
    db.commit()

    raw_blocks = resp.data.get("blocks") or []
    if not raw_blocks:
        raise api_error(502, "REREAD_EMPTY", "Máy không đọc được nội dung mới từ vùng ảnh này.")
    norm_rr = normalize_raw_ai_blocks(raw_blocks[:1])
    if not norm_rr:
        raise api_error(502, "REREAD_EMPTY", "Máy không đọc được nội dung mới từ vùng ảnh này.")
    raw = norm_rr[0]
    raw["id"] = block.id
    raw["bbox"] = block.bbox
    proposed = Block.model_validate(raw)
    return {
        "block_id": block.id,
        "model": resp.model,
        "proposed": proposed.model_dump(),
    }


def redraw_block_figure(
    db: Session,
    *,
    job: Job,
    page: Page,
    block_id: str,
    user: User,
    settings: Settings | None = None,
) -> tuple[Asset, PageIR]:
    """Redraw a figure block in sandbox; stores unapproved asset awaiting teacher choice."""
    s = settings or get_settings()
    ir, idx, block = _load_page_ir_and_block(db, page, block_id)
    if block.type != "figure":
        raise api_error(400, "NOT_A_FIGURE", "Chỉ khối hình vẽ mới có thể vẽ lại.")

    crop_path = None
    if block.figure and block.figure.asset_id:
        crop_asset = db.get(Asset, block.figure.asset_id)
        if crop_asset is not None:
            crop_path = safe_resolve(crop_asset.path, s)
    if crop_path is None:
        if not page.image_path:
            raise api_error(400, "NO_PAGE_IMAGE", "Không có ảnh trang để cắt hình.")
        crop_abs, _crop_rel = allocate_path("assets", job.id, ".png", prefix=f"tmp_crop_{block.id}_", settings=s)
        _crop_region(safe_resolve(page.image_path, s), block.bbox).save(crop_abs, format="PNG")
        crop_path = crop_abs

    out_abs, out_rel = allocate_path("assets", job.id, ".png", prefix=f"redraw_p{page.page_index}_{block.id}_", settings=s)
    caption_text = "".join(
        (r.s if hasattr(r, "s") else r.latex) for r in (block.figure.caption_runs if block.figure else [])
    )
    # Gather surrounding question/paragraph blocks on the same page so AI knows exact labels & geometry!
    context_lines: list[str] = []
    start_i = max(0, idx - 2)
    end_i = min(len(ir.blocks), idx + 3)
    for near_i in range(start_i, end_i):
        nb = ir.blocks[near_i]
        if nb.id == block.id or nb.type == "figure":
            continue
        txt = "".join((r.s if hasattr(r, "s") else f" {r.latex} ") for r in nb.runs).strip()
        if txt:
            context_lines.append(txt)
    context_text = "\n".join(context_lines)

    telemetry: list[AICallTelemetry] = []
    client = AIClient(s, on_call=telemetry.append)
    _, spec, model = redraw_figure_with_ai(
        crop_path,
        out_abs,
        caption_text=caption_text,
        context_text=context_text,
        client=client,
        job_id=job.id,
    )
    for rec in telemetry:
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
            job_id=job.id,
        )

    asset = Asset(
        job_id=job.id,
        page_id=page.id,
        kind="figure_redraw",
        path=out_rel,
        mime="image/png",
        approved=False,
        meta_json=json.dumps({"block_id": block.id, "model": model, "spec": spec}, ensure_ascii=False),
    )
    db.add(asset)
    db.flush()

    if block.figure is None:
        block.figure = Figure(asset_id="", redraw_asset_id=asset.id, redraw_status="pending")
    else:
        block.figure.redraw_asset_id = asset.id
        block.figure.redraw_status = "pending"
    ir.blocks[idx] = block
    append_ir_version(db, page_id=page.id, source="teacher", ir_json=ir.model_dump_json(), created_by=user.id)
    db.commit()
    return asset, ir


def recrop_block_figure(
    db: Session,
    *,
    job: Job,
    page: Page,
    block_id: str,
    bbox: list[float],
    user: User,
    settings: Settings | None = None,
) -> tuple[Asset, PageIR]:
    """Update a figure block's bbox from teacher drag-selection and re-crop from page image."""
    s = settings or get_settings()
    if len(bbox) != 4:
        raise api_error(400, "INVALID_BBOX", "Toạ độ vùng cắt phải gồm 4 số [x0, y0, x1, y1].")
    x0, y0, x1, y1 = [max(0.0, min(1.0, float(v))) for v in bbox]
    if x1 - x0 < 0.01 or y1 - y0 < 0.01:
        raise api_error(400, "BBOX_TOO_SMALL", "Vùng cắt quá nhỏ, vui lòng kéo rộng hơn.")

    if not page.image_path:
        raise api_error(400, "NO_PAGE_IMAGE", "Trang chưa có ảnh gốc để cắt lại hình.")

    ir, idx, block = _load_page_ir_and_block(db, page, block_id)
    if block.type != "figure":
        raise api_error(400, "NOT_A_FIGURE", "Chỉ khối hình vẽ mới có thể chọn lại vùng cắt.")

    page_img_path = safe_resolve(page.image_path, s)
    crop_abs, crop_rel = allocate_path(
        "assets", job.id, ".png", prefix=f"fig_recrop_p{page.page_index}_{block.id}_", settings=s
    )
    _, border_dirty, warn_reason = crop_and_enhance_figure(page_img_path, [x0, y0, x1, y1], crop_abs)

    asset = Asset(
        job_id=job.id,
        page_id=page.id,
        kind="figure_crop",
        path=crop_rel,
        mime="image/png",
        approved=True,
        meta_json=json.dumps({"block_id": block.id, "border_dirty": border_dirty, "manual_crop": True}, ensure_ascii=False),
    )
    db.add(asset)
    db.flush()

    block.bbox = [round(x0, 4), round(y0, 4), round(x1, 4), round(y1, 4)]
    if block.figure is None:
        block.figure = Figure(asset_id=asset.id)
    else:
        block.figure.asset_id = asset.id
    if border_dirty and warn_reason:
        block.needs_review = True
        block.review_reason = warn_reason
    else:
        block.needs_review = False
        block.review_reason = None

    ir.blocks[idx] = block
    append_ir_version(db, page_id=page.id, source="teacher", ir_json=ir.model_dump_json(), created_by=user.id)
    page.review_count = sum(1 for b in ir.blocks if b.needs_review)
    page.status = "needs_review" if page.review_count > 0 else "completed"
    recompute_job_status(db, job)
    db.commit()
    return asset, ir


def decide_block_figure(
    db: Session,
    *,
    job: Job,
    page: Page,
    block_id: str,
    decision: str,
    user: User,
) -> PageIR:
    """Approve redrawn figure or keep original crop (spec §10.6)."""
    if decision not in {"keep_original", "use_redraw"}:
        raise api_error(400, "INVALID_DECISION", "Lựa chọn phải là keep_original hoặc use_redraw.")
    ir, idx, block = _load_page_ir_and_block(db, page, block_id)
    if block.type != "figure" or block.figure is None:
        raise api_error(400, "NOT_A_FIGURE", "Khối này không phải hình vẽ.")

    if decision == "use_redraw":
        if not block.figure.redraw_asset_id:
            raise api_error(400, "NO_REDRAW", "Chưa có hình vẽ lại để duyệt.")
        asset = db.get(Asset, block.figure.redraw_asset_id)
        if asset is not None:
            asset.approved = True
        block.figure.redraw_status = "approved"
    else:
        if block.figure.redraw_asset_id:
            asset = db.get(Asset, block.figure.redraw_asset_id)
            if asset is not None:
                asset.approved = False
        block.figure.redraw_status = "rejected"

    block.needs_review = False
    block.review_reason = None
    ir.blocks[idx] = block
    append_ir_version(db, page_id=page.id, source="teacher", ir_json=ir.model_dump_json(), created_by=user.id)
    page.review_count = sum(1 for b in ir.blocks if b.needs_review)
    page.status = "needs_review" if page.review_count > 0 else "completed"
    recompute_job_status(db, job)
    db.commit()
    return ir
