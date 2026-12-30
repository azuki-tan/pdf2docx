"""Tests for inline LaTeX promotion and DOCX bold/italic/alignment styling."""
from __future__ import annotations

from pathlib import Path

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH

from app.schemas import PageIR, normalize_page_ir_latex
from app.services.export_docx import export_omml


def test_inline_latex_in_text_runs_is_promoted_to_math_and_omml(tmp_path: Path):
    ir = PageIR.model_validate(
        {
            "schema_version": 1,
            "page_index": 0,
            "size_pt": [595, 842],
            "mode": "clean_exam",
            "blocks": [
                {
                    "id": "b1",
                    "type": "header",
                    "bbox": [0.1, 0.02, 0.9, 0.08],
                    "confidence": 0.98,
                    "runs": [{"t": "text", "s": "ĐỀ THI THỬ TOÁN", "bold": True}],
                },
                {
                    "id": "b2",
                    "type": "question",
                    "bbox": [0.05, 0.1, 0.95, 0.3],
                    "confidence": 0.95,
                    "runs": [
                        {"t": "text", "s": "Câu 4. (3,0 điểm)\nCho \\Delta ABC nội tiếp (O; R). Lấy \\pi = 3,14 và tính tỉ số \\frac{h}{r}."}
                    ],
                },
                {
                    "id": "b3",
                    "type": "footer",
                    "bbox": [0.2, 0.9, 0.8, 0.95],
                    "confidence": 0.99,
                    "runs": [{"t": "text", "s": "-------------HẾT-------------"}],
                },
            ],
        }
    )

    norm = normalize_page_ir_latex(ir)
    assert norm.formula_count() == 3

    out = tmp_path / "styled.docx"
    res = export_omml([ir], out, verify=True)
    assert res.formula_exported == 3
    assert res.verification.get("ok") is True

    doc = Document(str(out))
    # Header centered & bold
    assert doc.paragraphs[0].alignment == WD_ALIGN_PARAGRAPH.CENTER
    assert doc.paragraphs[0].runs[0].bold is True

    # Question heading line ("Câu 4. (3,0 điểm)") is LEFT-aligned (not stretched), bold + italic
    q_head = doc.paragraphs[1]
    assert q_head.alignment == WD_ALIGN_PARAGRAPH.LEFT
    assert any(r.bold and "Câu 4." in r.text for r in q_head.runs)
    assert any(r.italic and "(3,0 điểm)" in r.text for r in q_head.runs)

    # Question body line has no raw \Delta / \pi / \frac in plain text
    q_body = doc.paragraphs[2]
    full_text = "".join(r.text for r in q_body.runs)
    assert "\\Delta" not in full_text
    assert "\\pi" not in full_text
    assert "\\frac" not in full_text

    # Footer centered & bold
    footer = doc.paragraphs[3]
    assert footer.alignment == WD_ALIGN_PARAGRAPH.CENTER
    assert footer.runs[0].bold is True


def test_omml_sqrt_sets_deghide_and_two_col_header_table(tmp_path: Path):
    import zipfile

    ir = PageIR.model_validate(
        {
            "schema_version": 1,
            "page_index": 0,
            "size_pt": [595, 842],
            "mode": "clean_exam",
            "blocks": [
                {
                    "id": "h1",
                    "type": "header",
                    "bbox": [0.05, 0.02, 0.42, 0.12],
                    "confidence": 0.98,
                    "runs": [{"t": "text", "s": "PHÒNG GD&ĐT\nTRƯỜNG THCS SƠN HẢI", "bold": True}],
                },
                {
                    "id": "h2",
                    "type": "header",
                    "bbox": [0.48, 0.02, 0.95, 0.12],
                    "confidence": 0.98,
                    "runs": [{"t": "text", "s": "ĐỀ THI THỬ\nMÔN: TOÁN", "bold": True}],
                },
                {
                    "id": "q1",
                    "type": "question",
                    "bbox": [0.05, 0.15, 0.95, 0.25],
                    "confidence": 0.95,
                    "runs": [
                        {"t": "text", "s": "Tính "},
                        {"t": "math", "latex": r"A = \sqrt{8} + \sqrt{18}", "display": False},
                    ],
                },
            ],
        }
    )
    out = tmp_path / "header_sqrt.docx"
    res = export_omml([ir], out, verify=True)
    assert res.ok
    doc = Document(str(out))
    assert len(doc.tables) == 1
    assert len(doc.tables[0].columns) == 2
    with zipfile.ZipFile(out) as zf:
        xml = zf.read("word/document.xml").decode("utf-8")
    assert "degHide" in xml


def test_rubric_table_converts_cell_latex_to_omml_and_sets_widths(tmp_path: Path):
    ir = PageIR.model_validate(
        {
            "schema_version": 1,
            "page_index": 0,
            "size_pt": [595, 842],
            "mode": "clean_exam",
            "blocks": [
                {
                    "id": "t1",
                    "type": "table",
                    "bbox": [0.05, 0.1, 0.95, 0.85],
                    "confidence": 0.95,
                    "table_html": (
                        "<table><thead><tr><th>Câu</th><th>Nội dung</th><th>Điểm</th></tr></thead>"
                        "<tbody><tr><td>5a</td><td>Thể tích khối cầu $V = \\frac{4}{3}\\pi R^3$<br>"
                        "Kết quả \\(V = 972\\pi\\)</td><td>0.25</td></tr></tbody></table>"
                    ),
                },
                {
                    "id": "f1",
                    "type": "footer",
                    "bbox": [0.45, 0.92, 0.55, 0.96],
                    "confidence": 0.99,
                    "runs": [{"t": "text", "s": "8"}],
                },
            ],
        }
    )
    out = tmp_path / "rubric.docx"
    res = export_omml([ir], out, verify=True)
    assert res.ok, res.verification
    assert res.formula_exported == 2
    doc = Document(str(out))
    tbl = doc.tables[0]
    # Col 1 ("Nội dung") must be much wider than Col 0 ("Câu") and Col 2 ("Điểm")
    assert tbl.columns[1].width > tbl.columns[0].width * 4
    # Cell text must not contain raw LaTeX
    cell_txt = tbl.cell(1, 1).text
    assert "\\frac" not in cell_txt
    assert "$" not in cell_txt
    # Bare page number "8" footer was stripped
    assert all(p.text.strip() != "8" for p in doc.paragraphs)


def test_nested_table_and_inline_figure_inside_rubric_cell(tmp_path: Path):
    from PIL import Image

    fig_png = tmp_path / "geom.png"
    Image.new("RGB", (200, 150), (240, 240, 240)).save(fig_png)

    ir = PageIR.model_validate(
        {
            "schema_version": 1,
            "page_index": 0,
            "size_pt": [595, 842],
            "mode": "clean_exam",
            "blocks": [
                {
                    "id": "t1",
                    "type": "table",
                    "bbox": [0.05, 0.05, 0.95, 0.9],
                    "confidence": 0.95,
                    "table_html": (
                        "<table><thead><tr><th>Câu</th><th>Nội dung</th><th>Điểm</th></tr></thead>"
                        "<tbody>"
                        "<tr><td>1b</td><td>Bảng kết quả:<table><tr><th></th><th>1</th><th>2</th></tr>"
                        "<tr><td>1</td><td>(1,1)</td><td>(1,2)</td></tr></table></td><td>0.25</td></tr>"
                        "<tr><td>4</td><td>[FIGURE:fig1]<br>Vẽ hình đến hết câu b</td><td>0.5</td></tr>"
                        "</tbody></table>"
                    ),
                },
                {
                    "id": "fig1",
                    "type": "figure",
                    "bbox": [0.2, 0.5, 0.7, 0.8],
                    "confidence": 0.95,
                    "figure": {"asset_id": "asset-fig1"},
                },
            ],
        }
    )
    out = tmp_path / "nested_and_fig.docx"
    res = export_omml([ir], out, asset_paths={"asset-fig1": fig_png}, verify=True)
    assert res.ok, res.verification
    doc = Document(str(out))
    outer = doc.tables[0]
    # Nested table inside row 1, col 1 (1b)
    nested = outer.cell(1, 1).tables
    assert len(nested) == 1
    assert len(nested[0].rows) == 2 and len(nested[0].columns) == 3
    # Figure embedded inside row 2, col 1 (Câu 4) and NOT duplicated outside
    assert len(doc.inline_shapes) == 1


def test_normalize_raw_ai_blocks_handles_stray_figure_and_math_keys():
    from app.pipeline.page_pipeline import normalize_raw_ai_blocks

    raw = [
        {
            "id": "b1",
            "type": "question",
            "bbox": [0.05, 0.1, 0.95, 0.2],
            "confidence": 0.9,
            "extra_unknown_key": "ignored",
            "runs": [
                {"t": "text", "s": "Tính "},
                {"t": "math", "latex": "x^2", "display": False, "italic": True, "bold": True},
            ],
        },
        {
            "id": "b2",
            "type": "figure",
            "bbox": [0.2, 0.3, 0.8, 0.6],
            "confidence": 0.9,
            "asset_id": "",
            "caption_runs": [{"t": "text", "s": "Hình 1"}],
        },
    ]
    cleaned = normalize_raw_ai_blocks(raw, {"engine": "test", "prompt_version": "v1"})
    ir = PageIR.model_validate(
        {"schema_version": 1, "page_index": 0, "size_pt": [595, 842], "mode": "clean_exam", "blocks": cleaned}
    )
    assert len(ir.blocks) == 2
    assert ir.blocks[1].figure is not None
    assert ir.blocks[1].figure.caption_runs[0].s == "Hình 1"
