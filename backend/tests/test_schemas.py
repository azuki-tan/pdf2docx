"""Tests for the IR schema and the table HTML sanitizer (spec §8)."""
from __future__ import annotations

import json

import pytest
from pydantic import ValidationError

from app.schemas import (
    SCHEMA_VERSION,
    PageIR,
    sanitize_table_html,
    validate_ir,
)


def _sample() -> dict:
    return {
        "schema_version": SCHEMA_VERSION,
        "page_index": 0,
        "size_pt": [595.28, 841.89],
        "mode": "clean_exam",
        "blocks": [
            {
                "id": "b1",
                "type": "header",
                "bbox": [0.1, 0.02, 0.9, 0.05],
                "confidence": 0.99,
                "runs": [{"t": "text", "s": "SỞ GIÁO DỤC VÀ ĐÀO TẠO"}],
                "provenance": {"engine": "mock", "prompt_version": "extract-v1"},
            },
            {
                "id": "b2",
                "type": "question",
                "bbox": [0.1, 0.1, 0.9, 0.2],
                "confidence": 0.95,
                "runs": [
                    {"t": "text", "s": "Câu 1. Giải phương trình "},
                    {"t": "math", "latex": r"x^2 - 5x + 6 = 0"},
                ],
            },
            {
                "id": "b3",
                "type": "choices",
                "bbox": [0.1, 0.2, 0.9, 0.3],
                "confidence": 0.9,
                "choices": [
                    {"label": "A.", "runs": [{"t": "math", "latex": "x=2"}]},
                    {"label": "B.", "runs": [{"t": "math", "latex": "x=3"}]},
                    {"label": "C.", "runs": [{"t": "text", "s": "Vô nghiệm"}]},
                    {"label": "D.", "runs": [{"t": "math", "latex": r"x=\frac{1}{2}"}]},
                ],
            },
            {
                "id": "b4",
                "type": "table",
                "bbox": [0.1, 0.35, 0.9, 0.55],
                "confidence": 0.8,
                "needs_review": True,
                "review_reason": "Bảng bị nghiêng nhẹ",
                "table_html": "<table><tr><th>Giá trị</th><th>Tần số</th></tr>"
                "<tr><td>1</td><td>2</td></tr></table>",
            },
            {
                "id": "b5",
                "type": "figure",
                "bbox": [0.1, 0.6, 0.6, 0.8],
                "confidence": 0.85,
                "figure": {
                    "asset_id": "asset-1",
                    "caption_runs": [
                        {"t": "text", "s": "Hình 1. Đồ thị "},
                        {"t": "math", "latex": "y=x^2"},
                    ],
                },
            },
        ],
    }


def test_valid_sample_roundtrip() -> None:
    ir = validate_ir(_sample())
    assert isinstance(ir, PageIR)
    assert ir.schema_version == 1
    assert [b.id for b in ir.blocks] == ["b1", "b2", "b3", "b4", "b5"]
    assert ir.blocks[2].choice_layout == "2x2"
    assert ir.blocks[3].choice_layout is None
    # formula_count: b2 (1) + b3 (3 of 4 choices) + b5 caption (1)
    assert ir.formula_count() == 5
    assert [b.id for b in ir.review_blocks()] == ["b4"]
    again = PageIR.model_validate_json(ir.to_json())
    assert again.to_json() == ir.to_json()


def test_validate_ir_accepts_json_string() -> None:
    ir = validate_ir(json.dumps(_sample(), ensure_ascii=False))
    assert len(ir.blocks) == 5


def test_choice_layout_auto_1col_and_2col() -> None:
    base = {
        "id": "c",
        "type": "choices",
        "bbox": [0, 0, 1, 1],
        "confidence": 0.5,
    }
    one = dict(base, choices=[{"label": "A.", "runs": [{"t": "text", "s": "1"}]}])
    two = dict(
        base,
        choices=[
            {"label": "A.", "runs": [{"t": "text", "s": "1"}]},
            {"label": "B.", "runs": [{"t": "text", "s": "2"}]},
        ],
    )
    ir1 = validate_ir({"page_index": 0, "size_pt": [1, 1], "mode": "auto", "blocks": [one]})
    ir2 = validate_ir({"page_index": 0, "size_pt": [1, 1], "mode": "auto", "blocks": [two]})
    assert ir1.blocks[0].choice_layout == "1col"
    assert ir2.blocks[0].choice_layout == "2col"


def test_run_kind_inferred_when_t_missing() -> None:
    data = {
        "page_index": 0,
        "size_pt": [100, 100],
        "mode": "auto",
        "blocks": [
            {
                "id": "b",
                "type": "question",
                "bbox": [0, 0, 1, 1],
                "confidence": 0.5,
                "runs": [{"s": "Tính "}, {"latex": "a+b"}],
            }
        ],
    }
    ir = validate_ir(data)
    assert ir.blocks[0].runs[0].t == "text"
    assert ir.blocks[0].runs[1].t == "math"
    assert ir.formula_count() == 1


def test_needs_review_requires_reason() -> None:
    data = _sample()
    data["blocks"][1]["needs_review"] = True
    with pytest.raises(ValidationError):
        validate_ir(data)


def test_needs_review_with_whitespace_reason_fails() -> None:
    data = _sample()
    data["blocks"][1]["needs_review"] = True
    data["blocks"][1]["review_reason"] = "   "
    with pytest.raises(ValidationError):
        validate_ir(data)


@pytest.mark.parametrize(
    "bbox",
    [
        [0.1, 0.2, 0.3],  # too short
        [1.1, 0.2, 0.3, 0.4],  # out of range
        [0.5, 0.2, 0.3, 0.4],  # x_max < x_min
        [0.1, 0.6, 0.3, 0.4],  # y_max < y_min
        [-0.1, 0.2, 0.3, 0.4],  # negative
    ],
)
def test_bad_bbox_rejected(bbox: list[float]) -> None:
    data = _sample()
    data["blocks"][0]["bbox"] = bbox
    with pytest.raises(ValidationError):
        validate_ir(data)


def test_control_chars_rejected_but_newline_and_tab_allowed() -> None:
    data = _sample()
    data["blocks"][1]["runs"][0]["s"] = "dòng 1\n\tcột\x0b"  # vertical tab is forbidden
    with pytest.raises(ValidationError):
        validate_ir(data)

    data = _sample()
    data["blocks"][1]["runs"][0]["s"] = "dòng 1\n\tcột"
    ir = validate_ir(data)
    assert ir.blocks[1].runs[0].s == "dòng 1\n\tcột"


def test_text_is_nfc_normalised() -> None:
    decomposed = "e\u0302\u0301"  # e + circumflex + acute -> "ế" composed
    data = _sample()
    data["blocks"][1]["runs"][0]["s"] = "Tìm " + decomposed
    ir = validate_ir(data)
    assert ir.blocks[1].runs[0].s == "Tìm ế"


def test_empty_latex_rejected() -> None:
    data = _sample()
    data["blocks"][1]["runs"][1]["latex"] = "   "
    with pytest.raises(ValidationError):
        validate_ir(data)


def test_extra_field_forbidden() -> None:
    data = _sample()
    data["blocks"][0]["solved_answer"] = "x=2"
    with pytest.raises(ValidationError):
        validate_ir(data)


def test_table_block_requires_table_html() -> None:
    data = _sample()
    data["blocks"][3]["table_html"] = None
    with pytest.raises(ValidationError):
        validate_ir(data)


def test_figure_block_requires_figure() -> None:
    data = _sample()
    data["blocks"][4]["figure"] = None
    with pytest.raises(ValidationError):
        validate_ir(data)


def test_duplicate_block_ids_rejected() -> None:
    data = _sample()
    data["blocks"][1]["id"] = "b1"
    with pytest.raises(ValidationError):
        validate_ir(data)


def test_schema_version_must_be_1() -> None:
    data = _sample()
    data["schema_version"] = 2
    with pytest.raises(ValidationError):
        validate_ir(data)


def test_confidence_range() -> None:
    data = _sample()
    data["blocks"][0]["confidence"] = 1.2
    with pytest.raises(ValidationError):
        validate_ir(data)


def test_empty_blocks_allowed() -> None:
    ir = validate_ir({"page_index": 0, "size_pt": [595.0, 842.0], "mode": "auto", "blocks": []})
    assert ir.blocks == []


# --------------------------------------------------------------------------
# sanitize_table_html
# --------------------------------------------------------------------------
def test_sanitize_keeps_span_attributes_and_structure() -> None:
    html = (
        '<table class="x" border="1"><thead><tr><th colspan="2" onclick="evil()">Điểm</th></tr></thead>'
        "<tbody><tr><td rowspan='2' style='color:red'>A</td><td>1</td></tr>"
        "<tr><td>2</td></tr></tbody></table>"
    )
    out = sanitize_table_html(html)
    assert out.startswith("<table>")
    assert 'colspan="2"' in out
    assert 'rowspan="2"' in out
    for bad in ("class=", "border=", "onclick", "style=", "<thead class"):
        assert bad not in out


def test_sanitize_strips_script_style_and_unknown_tags() -> None:
    html = (
        "<table><tr><td>1<script>alert('x')</script>2</td>"
        "<td><style>td{color:red}</style>3</td>"
        "<td><div><b>đậm</b> <a href='javascript:alert(1)'>link</a></div></td></tr></table>"
    )
    out = sanitize_table_html(html)
    low = out.lower()
    for bad in ("script", "alert", "style", "<div", "<b", "<a", "href", "javascript"):
        assert bad not in low
    assert ">12<" in out
    assert ">3<" in out
    assert "đậm" in out
    assert "link" in out


def test_sanitize_preserves_text_after_dropped_child() -> None:
    html = "<table><tr><td>trước<script>x()</script>sau</td></tr></table>"
    out = sanitize_table_html(html)
    assert "trướcsau" in out


def test_sanitize_escapes_special_text() -> None:
    html = "<table><tr><td>a &lt; b &amp; c</td></tr></table>"
    out = sanitize_table_html(html)
    assert "a &lt; b &amp; c" in out


def test_sanitize_non_integer_span_becomes_1_and_dropped() -> None:
    html = '<table><tr><td colspan="abc" rowspan="-3">x</td></tr></table>'
    out = sanitize_table_html(html)
    assert "colspan" not in out
    assert "rowspan" not in out


def test_sanitize_tfoot_mapped_to_tbody() -> None:
    html = "<table><tfoot><tr><td>Tổng</td></tr></tfoot></table>"
    out = sanitize_table_html(html)
    assert "<tbody>" in out
    assert "tfoot" not in out


@pytest.mark.parametrize(
    "html",
    [
        "",
        "   ",
        "<div>không có bảng</div>",
        "<table></table>",
    ],
)
def test_sanitize_rejects_invalid(html: str) -> None:
    with pytest.raises(ValueError):
        sanitize_table_html(html)


def test_sanitize_tolerates_unclosed_tags() -> None:
    out = sanitize_table_html("<table><tr><td>chưa đóng")
    assert out == "<table><tr><td>chưa đóng</td></tr></table>"


def test_sanitize_drops_unclosed_script_to_end() -> None:
    out = sanitize_table_html("<table><tr><td>x</td></tr></table><script>alert(1)")
    assert out == "<table><tr><td>x</td></tr></table>"


def test_sanitize_rejects_table_without_rows() -> None:
    with pytest.raises(ValueError):
        sanitize_table_html("<table><caption>chỉ có caption</caption></table>")


def test_sanitize_is_idempotent() -> None:
    html = "<table><tr><td rowspan='2'>A</td><td>B</td></tr><tr><td>C</td></tr></table>"
    once = sanitize_table_html(html)
    twice = sanitize_table_html(once)
    assert once == twice


def test_table_html_field_auto_sanitized() -> None:
    data = _sample()
    data["blocks"][3]["table_html"] = (
        '<table onclick="x()"><tr><td style="a">1</td></tr></table>'
    )
    ir = validate_ir(data)
    assert ir.blocks[3].table_html == "<table><tr><td>1</td></tr></table>"
