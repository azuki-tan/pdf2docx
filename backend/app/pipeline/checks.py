"""Deterministic hard checks on PageIR (spec §10.1 #6, §20.6).

Hard checks NEVER silently alter exam content or renumber questions.
When a check detects a likely issue, it marks ``block.needs_review = True``
with a short Vietnamese ``review_reason``.
"""
from __future__ import annotations

import re

import latex2mathml.converter

from ..schemas import Block, MathRun, PageIR, TextRun

_QUESTION_NUM_RE = re.compile(r"^\s*(?:Câu|Bài|Question)\s+(\d+)\b", re.IGNORECASE)
_DEC_COMMA_RE = re.compile(r"\b\d+,\d+\b")
_DEC_DOT_RE = re.compile(r"\b\d+\.\d+\b")


def _flag(block: Block, reason: str) -> None:
    if not block.needs_review:
        block.needs_review = True
        block.review_reason = reason
    elif block.review_reason and reason not in block.review_reason:
        combined = f"{block.review_reason}; {reason}"
        block.review_reason = combined[:200]


def _bbox_iou(a: list[float], b: list[float]) -> float:
    x0 = max(a[0], b[0])
    y0 = max(a[1], b[1])
    x1 = min(a[2], b[2])
    y1 = min(a[3], b[3])
    inter = max(0.0, x1 - x0) * max(0.0, y1 - y0)
    if inter <= 0:
        return 0.0
    area_a = max(0.0, a[2] - a[0]) * max(0.0, a[3] - a[1])
    area_b = max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])
    union = area_a + area_b - inter
    return inter / union if union > 0 else 0.0


def _block_plain_text(block: Block) -> str:
    parts: list[str] = []
    for r in block.runs:
        if isinstance(r, TextRun):
            parts.append(r.s)
    for c in block.choices:
        for r in c.runs:
            if isinstance(r, TextRun):
                parts.append(r.s)
    return " ".join(parts)


def _check_latex_parseable(latex: str) -> bool:
    if not latex or not latex.strip():
        return False
    # Quick balanced brace check
    depth = 0
    for ch in latex:
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth < 0:
                return False
    if depth != 0:
        return False
    try:
        latex2mathml.converter.convert(latex)
        return True
    except Exception:
        return False


def run_hard_checks(ir: PageIR, *, ink_regions: list[list[float]] | None = None) -> PageIR:
    """Run all deterministic checks in-place on a copy of ``ir`` and return it."""
    blocks = ir.blocks

    # 1. LaTeX parseability + low confidence
    for b in blocks:
        if b.confidence < 0.72:
            _flag(b, "Chữ mờ hoặc máy chưa đọc chắc")

        all_runs = list(b.runs)
        for c in b.choices:
            all_runs.extend(c.runs)
        if b.figure:
            all_runs.extend(b.figure.caption_runs)

        for r in all_runs:
            if isinstance(r, MathRun):
                if not _check_latex_parseable(r.latex):
                    _flag(b, "Công thức chưa chắc")
                    break

    # 2. Question numbering continuity (warn only, never renumber)
    last_q: int | None = None
    for b in blocks:
        if b.type == "question":
            txt = _block_plain_text(b)
            m = _QUESTION_NUM_RE.search(txt)
            if m:
                q_num = int(m.group(1))
                if last_q is not None and q_num != last_q + 1:
                    _flag(b, "Số thứ tự câu không liên tục")
                last_q = q_num

    # 3. Choices completeness (A-D)
    for b in blocks:
        if b.type == "choices":
            labels = [c.label.strip().rstrip(".").upper() for c in b.choices]
            if len(b.choices) < 4 or not {"A", "B", "C", "D"}.issubset(set(labels)):
                _flag(b, "Đáp án trắc nghiệm có thể thiếu")

    # 4. Abnormal bbox overlap
    for i in range(len(blocks)):
        for j in range(i + 1, len(blocks)):
            if _bbox_iou(blocks[i].bbox, blocks[j].bbox) > 0.65:
                _flag(blocks[j], "Khung nhận diện bị chồng lấn")

    # 5. Decimal separator consistency (§20.6)
    comma_blocks: list[Block] = []
    dot_blocks: list[Block] = []
    for b in blocks:
        txt = _block_plain_text(b)
        if _DEC_COMMA_RE.search(txt):
            comma_blocks.append(b)
        if _DEC_DOT_RE.search(txt):
            dot_blocks.append(b)
    if comma_blocks and dot_blocks:
        minority = dot_blocks if len(dot_blocks) <= len(comma_blocks) else comma_blocks
        for b in minority:
            _flag(b, "Dấu thập phân không nhất quán trên trang")

    # 6. Ink-covered regions in restore_clean mode (§10.2)
    if ir.mode == "restore_clean" and ink_regions:
        for b in blocks:
            for region in ink_regions:
                if len(region) == 4 and _bbox_iou(b.bbox, region) > 0.15:
                    _flag(b, "Bị vết mực che")
                    break

    return ir
