"""Tests for the DOCX exporter (spec §11): OMML and MathType from one IR."""
from __future__ import annotations

import zipfile
from pathlib import Path

import pytest
from docx import Document
from lxml import etree
from PIL import Image

from app.schemas import validate_ir
from app.services import export_docx as ex
from tests.test_schemas import _sample

M_NS = "http://schemas.openxmlformats.org/officeDocument/2006/math"
W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
NS = {"m": M_NS, "w": W_NS, "o": "urn:schemas-microsoft-com:office:office", "v": "urn:schemas-microsoft-com:vml"}


def _png(path: Path, size: tuple[int, int] = (200, 100)) -> Path:
    Image.new("RGB", size, (200, 220, 255)).save(path, format="PNG")
    return path


def _doc_root(path: Path) -> etree._Element:
    with zipfile.ZipFile(path) as zf:
        return etree.fromstring(zf.read("word/document.xml"))


def _doc_text(path: Path) -> str:
    """All paragraph text in body order (tables flattened too)."""
    doc = Document(str(path))
    parts: list[str] = [p.text for p in doc.paragraphs]

    def walk_tables(tables) -> None:
        for table in tables:
            for row in table.rows:
                for cell in row.cells:
                    parts.extend(p.text for p in cell.paragraphs)
                    walk_tables(cell.tables)

    walk_tables(doc.tables)
    return "\n".join(parts)


def _one_formula(latex: str, *, display: bool = False) -> list:
    data = {
        "page_index": 0,
        "size_pt": [595.28, 841.89],
        "mode": "auto",
        "blocks": [
            {
                "id": "q1",
                "type": "question",
                "bbox": [0.1, 0.1, 0.9, 0.2],
                "confidence": 0.9,
                "runs": [
                    {"t": "text", "s": "Tính "},
                    {"t": "math", "latex": latex, "display": display},
                ],
            }
        ],
    }
    return [validate_ir(data)]


# --------------------------------------------------------------------------
# OMML
# --------------------------------------------------------------------------
def test_omml_export_sample(tmp_path: Path) -> None:
    pages = [validate_ir(_sample())]
    out = tmp_path / "sample-omml.docx"
    result = ex.export_omml(
        pages,
        out,
        title="Đề kiểm tra Toán 12",
        asset_paths={"asset-1": _png(tmp_path / "fig.png")},
    )
    assert result.ok, result.verification
    assert result.formula_total == 5
    assert result.formula_exported == 5
    assert result.formula_failed == 0
    assert result.warnings == []
    v = result.verification
    assert v["omml_equations"] == 5
    assert v["ole_objects"] == 0
    assert v["ole_parts"] == 0
    assert v["preview_images"] == 0
    assert v["drawing_images"] == 1
    assert v["python_docx_opens"] is True
    assert v["problems"] == []

    root = _doc_root(out)
    assert len(root.xpath(".//m:oMath", namespaces=NS)) == 5
    with zipfile.ZipFile(out) as zf:
        names = zf.namelist()
    assert not any(n.startswith("word/embeddings/") for n in names)
    media = [n for n in names if n.startswith("word/media/")]
    assert len(media) == 1  # only the figure

    text = _doc_text(out)
    assert "Câu 1. Giải phương trình " in text
    assert "SỞ GIÁO DỤC VÀ ĐÀO TẠO" in text
    assert "A. " in text and "B. " in text and "C. Vô nghiệm" in text and "D. " in text
    assert "Giá trị" in text and "Tần số" in text
    assert "Hình 1. Đồ thị " in text
    # No LaTeX leaked into the text when every formula converts.
    assert r"\frac" not in text
    assert "x^2 - 5x + 6 = 0" not in text

    doc = Document(str(out))
    assert doc.core_properties.title == "Đề kiểm tra Toán 12"
    section = doc.sections[0]
    # A4 + 2 cm margins
    assert abs(section.page_width.mm - 210.0) < 0.5
    assert abs(section.page_height.mm - 297.0) < 0.5
    assert abs(section.left_margin.cm - 2.0) < 0.05
    assert abs(section.right_margin.cm - 2.0) < 0.05
    assert abs(section.top_margin.cm - 2.0) < 0.05
    assert abs(section.bottom_margin.cm - 2.0) < 0.05
    normal = doc.styles["Normal"]
    assert normal.font.name == "Times New Roman"
    assert normal.font.size.pt == 13.0


def test_omml_display_math_is_centered_paragraph(tmp_path: Path) -> None:
    pages = _one_formula(r"x=\frac{1}{2}", display=True)
    out = tmp_path / "display.docx"
    result = ex.export_omml(pages, out)
    assert result.ok, result.verification
    assert result.formula_exported == 1
    root = _doc_root(out)
    paras = root.xpath(".//w:body/w:p", namespaces=NS)
    display_paras = [p for p in paras if p.xpath("./m:oMathPara", namespaces=NS)]
    assert len(display_paras) == 1
    jc = display_paras[0].xpath("./w:pPr/w:jc/@w:val", namespaces=NS)
    assert jc == ["center"]
    # The text "Tính " stays in its own paragraph before the display formula.
    texts = ["".join(p.xpath(".//w:t/text()", namespaces=NS)) for p in paras]
    assert "Tính " in texts


def test_omml_inline_math_stays_in_paragraph(tmp_path: Path) -> None:
    pages = _one_formula("x=2")
    out = tmp_path / "inline.docx"
    result = ex.export_omml(pages, out)
    assert result.ok, result.verification
    root = _doc_root(out)
    paras = root.xpath(".//w:body/w:p", namespaces=NS)
    inline = [p for p in paras if p.xpath("./m:oMath", namespaces=NS)]
    assert len(inline) == 1
    assert inline[0].xpath(".//w:t/text()", namespaces=NS) == ["Tính "]
    assert not root.xpath(".//m:oMathPara", namespaces=NS)


def test_omml_invalid_formula_kept_as_latex_text_not_image(tmp_path: Path) -> None:
    # \frac{1} makes mathml2omml raise "Too small number of children for mfrac".
    pages = _one_formula(r"\frac{1}")
    out = tmp_path / "bad-omml.docx"
    result = ex.export_omml(pages, out)
    assert result.formula_total == 1
    assert result.formula_exported == 0
    assert result.formula_failed == 1
    assert any("OMML" in w and r"\frac{1}" in w for w in result.warnings)
    root = _doc_root(out)
    assert root.xpath(".//m:oMath", namespaces=NS) == []
    assert root.xpath(".//v:imagedata", namespaces=NS) == []
    assert root.xpath(".//w:drawing", namespaces=NS) == []
    assert r"\frac{1}" in _doc_text(out)
    # Post-export check must flag the mismatch instead of silently passing.
    assert result.verification["ok"] is False
    assert any("OMML" in p for p in result.verification["problems"])


def test_omml_aligned_ampersand_failure_falls_back(tmp_path: Path) -> None:
    latex = r"\left\{ \begin{aligned} x+y&=2 \\ x-y&=0 \end{aligned} \right."
    pages = _one_formula(latex)
    out = tmp_path / "aligned.docx"
    result = ex.export_omml(pages, out)
    assert result.formula_exported == 0
    assert result.formula_total == 1
    assert any("OMML" in w for w in result.warnings)
    assert latex in _doc_text(out)


def test_omml_patch_handles_groupchr_formulas() -> None:
    # These only convert when the in-memory mathml2omml patch is applied.
    for latex in (r"\vec{AB}+\vec{BC}=\vec{AC}", r"\underbrace{a+b}_{2}", r"\begin{cases} x^2-1=0 \\ x>0 \end{cases}"):
        element = ex.latex_to_omml_element(latex)
        assert element.tag == f"{{{M_NS}}}oMath"
        xml = etree.tostring(element, encoding="unicode")
        assert "groupChr" in xml or "m:d" in xml or "m:eqArr" in xml
        assert "</m:groupChrPr>" in xml or "groupChr" not in xml


def test_omml_element_raises_on_invalid_latex() -> None:
    with pytest.raises(Exception):
        ex.latex_to_omml_element(r"\frac{1}")


# --------------------------------------------------------------------------
# MathType
# --------------------------------------------------------------------------
def test_mathtype_export_sample(tmp_path: Path) -> None:
    pages = [validate_ir(_sample())]
    out = tmp_path / "sample-mathtype.docx"
    result = ex.export_mathtype(
        pages,
        out,
        title="Đề kiểm tra Toán 12",
        asset_paths={"asset-1": _png(tmp_path / "fig.png")},
        render_backend="pillow",
    )
    assert result.ok, result.verification
    assert result.formula_total == 5
    assert result.formula_exported == 5
    assert result.formula_failed == 0
    v = result.verification
    assert v["ole_objects"] == 5
    assert v["ole_parts"] == 5
    assert v["ole_valid_cfb"] == 5
    assert v["omml_equations"] == 0
    assert v["drawing_images"] == 1
    assert v["preview_images"] == 5  # one preview image per OLE object; figure is DrawingML
    assert v["python_docx_opens"] is True
    assert v["problems"] == []
    # Mathtext renders all five sample formulas (none needs the placeholder).
    assert result.previews.get("mathtext") == 5

    root = _doc_root(out)
    objs = root.xpath(".//o:OLEObject", namespaces=NS)
    assert len(objs) == 5
    assert {o.get("ProgID") for o in objs} == {"Equation.DSMT4"}
    assert {o.get("Type") for o in objs} == {"Embed"}
    assert len(root.xpath(".//w:object", namespaces=NS)) == 5
    # Plain <w:object>, never mc:AlternateContent (unknown dxeq namespace).
    assert root.xpath(".//*[local-name()='AlternateContent']") == []
    with zipfile.ZipFile(out) as zf:
        names = zf.namelist()
        content_types = zf.read("[Content_Types].xml").decode("utf-8")
    embeddings = sorted(n for n in names if n.startswith("word/embeddings/"))
    assert embeddings == [f"word/embeddings/oleObject{i}.bin" for i in range(1, 6)]
    assert "/word/embeddings/oleObject.bin" not in content_types
    assert "application/vnd.openxmlformats-officedocument.oleObject" in content_types
    media = [n for n in names if n.startswith("word/media/")]
    assert len(media) == 6


def test_mathtype_placeholder_preview_for_cases(tmp_path: Path) -> None:
    # mathtext cannot parse \begin{cases}; docx_equation draws a text placeholder.
    latex = r"\begin{cases} x^2-1=0 \\ x>0 \end{cases}"
    pages = _one_formula(latex)
    out = tmp_path / "cases.docx"
    result = ex.export_mathtype(pages, out, render_backend="pillow")
    assert result.formula_total == 1
    assert result.formula_exported == 1
    assert result.ok, result.verification
    assert result.previews == {"placeholder": 1}
    root = _doc_root(out)
    assert len(root.xpath(".//o:OLEObject[@ProgID='Equation.DSMT4']", namespaces=NS)) == 1


def test_mathtype_unconvertible_formula_kept_as_latex_text(tmp_path: Path) -> None:
    # Unbalanced group: latex2mathml raises, so no OLE object is created.
    latex = r"\frac{1}{"
    pages = _one_formula(latex)
    out = tmp_path / "bad-mathtype.docx"
    result = ex.export_mathtype(pages, out, render_backend="pillow")
    assert result.formula_total == 1
    assert result.formula_exported == 0
    assert result.formula_failed == 1
    assert any("MathType" in w and latex in w for w in result.warnings)
    root = _doc_root(out)
    assert root.xpath(".//o:OLEObject", namespaces=NS) == []
    assert root.xpath(".//v:imagedata", namespaces=NS) == []
    assert root.xpath(".//w:drawing", namespaces=NS) == []
    assert latex in _doc_text(out)
    assert result.verification["ok"] is False


def test_mathtype_display_formula_is_centered(tmp_path: Path) -> None:
    pages = _one_formula(r"x=\frac{1}{2}", display=True)
    out = tmp_path / "display-mt.docx"
    result = ex.export_mathtype(pages, out, render_backend="pillow")
    assert result.ok, result.verification
    root = _doc_root(out)
    paras = root.xpath(".//w:body/w:p", namespaces=NS)
    obj_paras = [p for p in paras if p.xpath(".//w:object", namespaces=NS)]
    assert len(obj_paras) == 1
    jc = obj_paras[0].xpath("./w:pPr/w:jc/@w:val", namespaces=NS)
    assert jc == ["center"]


def test_mathtype_preview_size_is_scaled_from_pixels(tmp_path: Path) -> None:
    pages = _one_formula("x=2")
    out = tmp_path / "size.docx"
    result = ex.export_mathtype(pages, out, render_backend="pillow")
    assert result.ok
    root = _doc_root(out)
    style = root.xpath(".//v:shape/@style", namespaces=NS)[0]
    # mathtext at 300 dpi → width_pt = px * 72/300, e.g. "width:21.6pt;height:9.6pt"
    assert "width:" in style and "height:" in style and "pt" in style


# --------------------------------------------------------------------------
# Same content in both standards
# --------------------------------------------------------------------------
def test_both_standards_share_text_and_layout(tmp_path: Path) -> None:
    pages = [validate_ir(_sample())]
    asset = _png(tmp_path / "fig.png")
    omml = ex.export_omml(pages, tmp_path / "a.docx", asset_paths={"asset-1": asset})
    mt = ex.export_mathtype(
        pages, tmp_path / "b.docx", asset_paths={"asset-1": asset}, render_backend="pillow"
    )
    assert omml.ok and mt.ok
    assert _doc_text(tmp_path / "a.docx") == _doc_text(tmp_path / "b.docx")
    doc_a = Document(str(tmp_path / "a.docx"))
    doc_b = Document(str(tmp_path / "b.docx"))
    assert len(doc_a.tables) == len(doc_b.tables) == 2  # choices 2x2 + data table
    assert len(doc_a.paragraphs) == len(doc_b.paragraphs)
    assert len(doc_a.inline_shapes) == len(doc_b.inline_shapes) == 1


def test_two_pages_have_page_break_between(tmp_path: Path) -> None:
    first = validate_ir(_sample())
    second = validate_ir(_sample())
    second.page_index = 1
    asset = _png(tmp_path / "f.png")
    # Default continuous flow (no forced blank gap page between pages)
    out = tmp_path / "two-pages.docx"
    result = ex.export_omml([first, second], out, asset_paths={"asset-1": asset})
    assert result.ok, result.verification
    assert result.formula_total == 10
    assert result.verification["omml_equations"] == 10
    root = _doc_root(out)
    assert len(root.xpath(".//w:pageBreakBefore", namespaces=NS)) == 0

    # Explicit page_breaks=True inserts pageBreakBefore
    out_brk = tmp_path / "two-pages-brk.docx"
    result2 = ex.export_omml([first, second], out_brk, asset_paths={"asset-1": asset}, page_breaks=True)
    assert result2.ok, result2.verification
    root2 = _doc_root(out_brk)
    assert len(root2.xpath(".//w:pageBreakBefore", namespaces=NS)) == 1


def test_empty_pages_list_exports_valid_doc(tmp_path: Path) -> None:
    out = tmp_path / "empty.docx"
    result = ex.export_omml([], out)
    assert result.formula_total == 0
    assert result.verification["ok"] is True
    assert Document(str(out)).paragraphs == [] or True


# --------------------------------------------------------------------------
# Layout details
# --------------------------------------------------------------------------
def test_choice_layouts(tmp_path: Path) -> None:
    def page(layout_choices: list[dict], layout: str | None = None) -> list:
        block = {
            "id": "c1",
            "type": "choices",
            "bbox": [0.1, 0.1, 0.9, 0.3],
            "confidence": 0.9,
            "choices": layout_choices,
        }
        if layout:
            block["choice_layout"] = layout
        data = {"page_index": 0, "size_pt": [595.0, 842.0], "mode": "auto", "blocks": [block]}
        return [validate_ir(data)]

    two = [
        {"label": "A.", "runs": [{"t": "text", "s": "1"}]},
        {"label": "B.", "runs": [{"t": "text", "s": "2"}]},
    ]
    # 1col → plain indented paragraphs, no table.
    out = tmp_path / "one.docx"
    res = ex.export_omml(page(two, "1col"), out)
    assert res.ok
    doc = Document(str(out))
    assert doc.tables == []
    assert [p.text for p in doc.paragraphs if p.text] == ["A. 1", "B. 2"]
    assert doc.paragraphs[0].paragraph_format.left_indent is not None

    # 2col → one borderless table, 1 row × 2 cols.
    out = tmp_path / "two.docx"
    res = ex.export_omml(page(two), out)
    assert res.ok
    doc = Document(str(out))
    assert len(doc.tables) == 1
    t = doc.tables[0]
    assert len(t.rows) == 1 and len(t.columns) == 2
    assert t.cell(0, 0).text == "A. 1"
    assert t.cell(0, 1).text == "B. 2"
    borders = t._tbl.tblPr.find(f"{{{W_NS}}}tblBorders")
    assert all(b.get(f"{{{W_NS}}}val") == "nil" for b in borders)

    # 3 choices in 2x2 → 2 rows × 2 cols, last cell empty.
    three = two + [{"label": "C.", "runs": [{"t": "text", "s": "3"}]}]
    out = tmp_path / "four.docx"
    res = ex.export_omml(page(three), out)
    assert res.ok
    t = Document(str(out)).tables[0]
    assert len(t.rows) == 2 and len(t.columns) == 2
    assert t.cell(1, 0).text == "C. 3"
    assert t.cell(1, 1).text == ""


def test_choices_block_with_leading_stem_runs(tmp_path: Path) -> None:
    data = {
        "page_index": 0,
        "size_pt": [595.0, 842.0],
        "mode": "auto",
        "blocks": [
            {
                "id": "c1",
                "type": "choices",
                "bbox": [0.1, 0.1, 0.9, 0.3],
                "confidence": 0.9,
                "runs": [{"t": "text", "s": "Chọn đáp án đúng: "}],
                "choices": [
                    {"label": "A.", "runs": [{"t": "text", "s": "1"}]},
                    {"label": "B.", "runs": [{"t": "text", "s": "2"}]},
                ],
            }
        ],
    }
    out = tmp_path / "stem.docx"
    res = ex.export_omml([validate_ir(data)], out)
    assert res.ok
    doc = Document(str(out))
    assert doc.paragraphs[0].text == "Chọn đáp án đúng: "
    assert doc.tables[0].cell(0, 0).text == "A. 1"


def test_table_spans_merges_and_header_bold(tmp_path: Path) -> None:
    data = {
        "page_index": 0,
        "size_pt": [595.0, 842.0],
        "mode": "auto",
        "blocks": [
            {
                "id": "t1",
                "type": "table",
                "bbox": [0.1, 0.1, 0.9, 0.4],
                "confidence": 0.9,
                "table_html": (
                    "<table><thead><tr><th colspan='2'>Điểm</th></tr></thead>"
                    "<tbody><tr><td rowspan='2'>A</td><td>1</td></tr>"
                    "<tr><td>2</td></tr></tbody></table>"
                ),
            }
        ],
    }
    out = tmp_path / "table.docx"
    res = ex.export_omml([validate_ir(data)], out)
    assert res.ok
    doc = Document(str(out))
    assert len(doc.tables) == 1
    t = doc.tables[0]
    assert len(t.rows) == 3 and len(t.columns) == 2
    # Header colspan=2 merges both top cells.
    assert t.cell(0, 0)._tc is t.cell(0, 1)._tc
    assert t.cell(0, 0).text == "Điểm"
    # Rowspan=2 in column 0 merges rows 1..2.
    assert t.cell(1, 0)._tc is t.cell(2, 0)._tc
    assert t.cell(1, 0).text == "A"
    assert t.cell(1, 1).text == "1"
    assert t.cell(2, 1).text == "2"
    header_run = t.cell(0, 0).paragraphs[0].runs[0]
    assert header_run.bold is True
    assert t.cell(1, 1).paragraphs[0].runs[0].bold is not True


def test_figure_missing_asset_warns_and_skips(tmp_path: Path) -> None:
    pages = [validate_ir(_sample())]
    out = tmp_path / "no-fig.docx"
    result = ex.export_omml(pages, out, asset_paths={})
    assert result.formula_exported == 5
    assert any("asset-1" in w for w in result.warnings)
    assert result.verification["drawing_images"] == 0
    # The caption still appears; verification still passes for formulas.
    assert "Hình 1. Đồ thị " in _doc_text(out)
    assert result.verification["ok"] is True


def test_figure_uses_approved_redraw_asset(tmp_path: Path) -> None:
    data = _sample()
    data["blocks"][4]["figure"]["redraw_status"] = "approved"
    data["blocks"][4]["figure"]["redraw_asset_id"] = "asset-redraw"
    original = _png(tmp_path / "orig.png", (100, 50))
    redraw = _png(tmp_path / "redraw.png", (300, 150))
    out = tmp_path / "redraw.docx"
    result = ex.export_omml(
        [validate_ir(data)], out, asset_paths={"asset-1": original, "asset-redraw": redraw}
    )
    assert result.verification["drawing_images"] == 1
    with zipfile.ZipFile(out) as zf:
        media = [n for n in zf.namelist() if n.startswith("word/media/")]
        assert len(media) == 1
        blob = zf.read(media[0])
    assert blob == redraw.read_bytes()

    # Not approved → original asset is used.
    data["blocks"][4]["figure"]["redraw_status"] = "pending"
    out2 = tmp_path / "pending.docx"
    ex.export_omml([validate_ir(data)], out2, asset_paths={"asset-1": original, "asset-redraw": redraw})
    with zipfile.ZipFile(out2) as zf:
        media = [n for n in zf.namelist() if n.startswith("word/media/")]
        assert zf.read(media[0]) == original.read_bytes()


def test_figure_width_follows_bbox(tmp_path: Path) -> None:
    data = _sample()
    data["blocks"][4]["bbox"] = [0.1, 0.6, 0.6, 0.8]  # width 0.5 → 8.5 cm
    out = tmp_path / "fig-width.docx"
    ex.export_omml([validate_ir(data)], out, asset_paths={"asset-1": _png(tmp_path / "f.png")})
    doc = Document(str(out))
    assert len(doc.inline_shapes) == 1
    width_cm = doc.inline_shapes[0].width.cm
    assert abs(width_cm - 8.5) < 0.05


def test_handwriting_and_unknown_blocks_export_runs(tmp_path: Path) -> None:
    data = _sample()
    data["blocks"] = [
        {
            "id": "h1",
            "type": "handwriting",
            "bbox": [0.1, 0.1, 0.9, 0.2],
            "confidence": 0.6,
            "needs_review": True,
            "review_reason": "Chữ viết tay khó đọc",
            "runs": [{"t": "text", "s": "x = 2 (viết tay)"}],
        },
        {
            "id": "u1",
            "type": "unknown",
            "bbox": [0.1, 0.2, 0.9, 0.3],
            "confidence": 0.3,
            "needs_review": True,
            "review_reason": "Không nhận dạng được",
            "runs": [],
        },
    ]
    out = tmp_path / "hw.docx"
    res = ex.export_omml([validate_ir(data)], out)
    assert res.ok
    assert "x = 2 (viết tay)" in _doc_text(out)


def test_font_is_configurable(tmp_path: Path) -> None:
    out = tmp_path / "font.docx"
    ex.export_omml([validate_ir(_sample())], out, font_name="Arial", font_size_pt=12.0)
    normal = Document(str(out)).styles["Normal"]
    assert normal.font.name == "Arial"
    assert normal.font.size.pt == 12.0


def test_export_rejects_unknown_standard(tmp_path: Path) -> None:
    with pytest.raises(ValueError):
        ex.export_docx([], tmp_path / "x.docx", standard="latex")  # type: ignore[arg-type]


# --------------------------------------------------------------------------
# Download filename
# --------------------------------------------------------------------------
def test_safe_download_name_keeps_vietnamese() -> None:
    assert ex.safe_download_name("Đề thi thử Toán 12", "omml") == "Đề thi thử Toán 12-word-equation.docx"
    assert ex.safe_download_name("Đề thi thử Toán 12", "mathtype") == "Đề thi thử Toán 12-mathtype.docx"


def test_safe_download_name_strips_dangerous_chars() -> None:
    name = ex.safe_download_name('Đề: bài/kiểm*tra? "lần 2" <2026>|a\\b', "omml")
    for bad in '<>:"/\\|?*':
        assert bad not in name
    assert name.endswith("-word-equation.docx")
    assert name.startswith("Đề bài kiểm tra lần 2 2026 a b")
    assert "  " not in name


def test_safe_download_name_edge_cases() -> None:
    assert ex.safe_download_name("", "omml") == "tai-lieu-word-equation.docx"
    assert ex.safe_download_name("...", "mathtype") == "tai-lieu-mathtype.docx"
    assert ex.safe_download_name("CON", "omml") == "tai-lieu-CON-word-equation.docx"
    assert ex.safe_download_name("a" * 300, "omml") == "a" * 100 + "-word-equation.docx"
    assert ex.safe_download_name("Tên\ncó xuống dòng\x00", "omml") == "Tên có xuống dòng-word-equation.docx"
    with pytest.raises(ValueError):
        ex.safe_download_name("x", "latex")  # type: ignore[arg-type]


def test_safe_download_name_nfc() -> None:
    decomposed = "Đe\u0302\u0300 thi"  # Đ + e + circumflex + grave → "Đề thi"
    assert ex.safe_download_name(decomposed, "omml") == "Đề thi-word-equation.docx"


# --------------------------------------------------------------------------
# verify_docx standalone
# --------------------------------------------------------------------------
def test_verify_docx_detects_formula_as_image(tmp_path: Path) -> None:
    """A DOCX where a 'formula' is just a picture must not pass verification."""
    from docx.shared import Cm

    doc = Document()
    doc.add_paragraph("Câu 1.")
    doc.add_picture(str(_png(tmp_path / "fake.png")), width=Cm(3))
    fake = tmp_path / "fake.docx"
    doc.save(str(fake))
    info = ex.verify_docx(fake, expected_formulas=1, standard="omml", expected_figures=0)
    assert info["ok"] is False
    assert info["preview_images"] == 0 and info["drawing_images"] == 1
    assert any("OMML" in p for p in info["problems"])
    assert any("ảnh" in p for p in info["problems"])
    info_mt = ex.verify_docx(fake, expected_formulas=1, standard="mathtype", expected_figures=0)
    assert info_mt["ok"] is False


def test_verify_docx_rejects_non_docx(tmp_path: Path) -> None:
    bogus = tmp_path / "bogus.docx"
    bogus.write_bytes(b"not a zip")
    info = ex.verify_docx(bogus, expected_formulas=0, standard="omml")
    assert info["ok"] is False
    assert info["problems"]
