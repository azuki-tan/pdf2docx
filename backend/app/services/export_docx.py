"""DOCX export from the IR (spec §11): two formula standards from one IR.

``standard="omml"``
    LaTeX → MathML (``latex2mathml``) → OMML (``mathml2omml`` with a local
    in-memory patch for its broken ``m:groupChrPr`` closing tag) appended as
    ``<m:oMath>`` (inline) or ``<m:oMathPara>`` (display, centered paragraph).

``standard="mathtype"``
    LaTeX → MathML → MTEF (``docx-equation``) wrapped in an OLE compound file
    (``Equation.DSMT4``) with a PNG preview, embedded as a plain ``<w:object>``
    run (no ``mc:AlternateContent`` / unknown ``dxeq`` namespace, which makes
    Word ignore the OLE object).

Both exports walk the same IR through the same layout code, so the documents
differ only in how formulas are stored.  A formula that cannot be converted is
kept as plain LaTeX text and reported in ``ExportResult.warnings`` — never as
an image (constraint C9).

Layout: A4, margins 2 cm, Times New Roman 13 pt by default (configurable),
line spacing 1.15, 4 pt after paragraphs.  One IR page → one Word page (a page
break separates pages).  IR carries no alignment, so every text block is
left-aligned; display math and figures are centered.
"""
from __future__ import annotations

import io
import math
import re
import shutil
import subprocess
import tempfile
import unicodedata
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable, Literal, Mapping, Sequence

from lxml import etree

from docx import Document
from docx.document import Document as DocxDocument
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.opc.constants import CONTENT_TYPE as CT, RELATIONSHIP_TYPE as RT
from docx.opc.part import Part
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import qn
from docx.shared import Cm, Mm, Pt
from docx.table import Table
from docx.text.paragraph import Paragraph

from app.schemas import Block, Choice, MathRun, PageIR, Run, TextRun, normalize_page_ir_latex, split_inline_latex_runs

FormulaStandard = Literal["omml", "mathtype"]
STANDARDS: tuple[str, ...] = ("omml", "mathtype")

M_NS = "http://schemas.openxmlformats.org/officeDocument/2006/math"
W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
O_NS = "urn:schemas-microsoft-com:office:office"
V_NS = "urn:schemas-microsoft-com:vml"
R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"

DEFAULT_FONT_NAME = "Times New Roman"
DEFAULT_FONT_SIZE_PT = 13.0
PAGE_WIDTH_MM = 210.0
PAGE_HEIGHT_MM = 297.0
MARGIN_CM = 2.0
TEXT_WIDTH_CM = PAGE_WIDTH_MM / 10.0 - 2 * MARGIN_CM  # 17.0 cm

MATHTYPE_PROG_ID = "Equation.DSMT4"
PREVIEW_DPI = 300
MATPLOTLIB_PT_PER_PX = 72.0 / PREVIEW_DPI  # natural size of a 13 pt glyph
MAX_FIGURE_HEIGHT_CM = 18.0
MIN_FIGURE_WIDTH_CM = 2.0

_MAX_TABLE_ROWS = 500
_MAX_TABLE_COLS = 50

# mathml2omml 0.0.2 closes the groupChr property block with the wrong tag in
# MUnder.to_str / MOver.to_str, producing invalid XML for \vec, \overrightarrow
# and \underbrace.  Both occurrences are fixed by an exact string replacement
# applied in memory only (site-packages is never modified).
_OMML_PATCH_FROM = "'</m:groupChr>'\n                    '%s'"
_OMML_PATCH_TO = "'</m:groupChrPr>'\n                    '%s'"

_QUESTION_HEAD_RE = re.compile(
    r"^(\s*(?:Câu|Bài|Phần|Question)\s+[0-9IVX]+[\.:]?)(.*)$",
    re.IGNORECASE | re.DOTALL,
)
_POINTS_PARENS_RE = re.compile(r"(\(\s*\d+(?:[.,]\d+)?\s*điểm\s*\))", re.IGNORECASE)

_ALIGN_MAP = {
    "left": WD_ALIGN_PARAGRAPH.LEFT,
    "center": WD_ALIGN_PARAGRAPH.CENTER,
    "right": WD_ALIGN_PARAGRAPH.RIGHT,
    "justify": WD_ALIGN_PARAGRAPH.JUSTIFY,
}


# --------------------------------------------------------------------------
# LaTeX → MathML → OMML
# --------------------------------------------------------------------------
_omml_ns: dict[str, Any] | None = None


def _get_omml_module() -> dict[str, Any]:
    """Import mathml2omml and apply the groupChrPr patch once, in memory."""
    global _omml_ns
    if _omml_ns is None:
        import mathml2omml

        src_file = mathml2omml.__file__
        source = Path(src_file).read_text(encoding="utf-8")
        if _OMML_PATCH_FROM in source:
            source = source.replace(_OMML_PATCH_FROM, _OMML_PATCH_TO)
            exec(compile(source, src_file, "exec"), mathml2omml.__dict__)
        _omml_ns = mathml2omml.__dict__
    return _omml_ns


_MATH_WRAPPER_RE = re.compile(r"\\(?:mathrel|mathbin|mathord|mathop)\s*\{([^{}]*)\}")


def _normalize_latex_for_mathml(latex: str) -> str:
    """Normalize LaTeX macros unsupported by latex2mathml (e.g. \\mathrel{\\vdots}, \\mathrel{\\square})."""
    s = latex
    # Unwrap \mathrel{...}, \mathbin{...}, \mathord{...}, \mathop{...}
    for _ in range(3):
        new_s = _MATH_WRAPPER_RE.sub(r"\1", s)
        if new_s == s:
            break
        s = new_s
    replacements = (
        (r"\dfrac", r"\frac"),
        (r"\tfrac", r"\frac"),
        (r"\leqslant", r"\le"),
        (r"\geqslant", r"\ge"),
        (r"\square", r"\Box"),
        (r"\not\vdots", r"\nmid"),
        (r"\displaystyle", ""),
        (r"\textstyle", ""),
    )
    for old, new in replacements:
        s = s.replace(old, new)
    return s.strip()


def latex_to_mathml(latex: str, *, display: bool = False) -> str:
    """LaTeX → MathML string via latex2mathml (raises on unparsable input)."""
    import latex2mathml.converter as l2m

    return l2m.convert(_normalize_latex_for_mathml(latex), display="block" if display else "inline")


def _fix_omml_radicals(el: etree._Element) -> None:
    """Inject <m:degHide m:val="1"/> on square roots so Word hides the empty degree box."""
    rad_tag = f"{{{M_NS}}}rad"
    rad_pr_tag = f"{{{M_NS}}}radPr"
    deg_tag = f"{{{M_NS}}}deg"
    deg_hide_tag = f"{{{M_NS}}}degHide"
    val_attr = f"{{{M_NS}}}val"
    for rad in el.iter(rad_tag):
        deg = rad.find(deg_tag)
        if deg is None or (len(deg) == 0 and not (deg.text or "").strip()):
            rad_pr = rad.find(rad_pr_tag)
            if rad_pr is None:
                rad_pr = etree.Element(rad_pr_tag)
                rad.insert(0, rad_pr)
            if rad_pr.find(deg_hide_tag) is None:
                dh = etree.SubElement(rad_pr, deg_hide_tag)
                dh.set(val_attr, "1")


def latex_to_omml_element(latex: str) -> etree._Element:
    """LaTeX → ``<m:oMath>`` lxml element; raises on any conversion failure."""
    mml = latex_to_mathml(latex)
    mod = _get_omml_module()
    fragment = mod["convert"](mml)
    root = etree.fromstring(f'<root xmlns:m="{M_NS}">{fragment}</root>'.encode("utf-8"))
    omath_tag = f"{{{M_NS}}}oMath"
    children = list(root)
    if not children:
        raise ValueError("mathml2omml không trả về oMath")
    if len(children) == 1 and children[0].tag == omath_tag:
        _fix_omml_radicals(children[0])
        return children[0]
    # Defensive: several top-level elements → wrap them in one oMath.
    wrapper = etree.Element(omath_tag, nsmap={"m": M_NS})
    for child in children:
        if child.tag == omath_tag:
            for sub in list(child):
                wrapper.append(sub)
        else:
            wrapper.append(child)
    _fix_omml_radicals(wrapper)
    return wrapper


# --------------------------------------------------------------------------
# MathType preview + OLE preparation
# --------------------------------------------------------------------------
def find_chromium(explicit: str | None = None) -> str | None:
    """Locate a Chromium/Chrome/Edge binary for headless MathML previews."""
    import os

    candidates: list[str] = []
    if explicit:
        candidates.append(explicit)
    for env in ("CHROMIUM_PATH", "CHROME_PATH", "GOOGLE_CHROME_PATH"):
        value = (os.environ.get(env) or "").strip()
        if value:
            candidates.append(value)
    for name in (
        "chromium",
        "chromium-browser",
        "google-chrome",
        "google-chrome-stable",
        "microsoft-edge",
        "microsoft-edge-stable",
        "chrome",
    ):
        found = shutil.which(name)
        if found:
            candidates.append(found)
    for candidate in candidates:
        path = Path(candidate)
        if path.is_file():
            return str(path)
    return None


@dataclass
class _PreparedEquation:
    latex: str
    ole_blob: bytes
    png_path: Path
    width_px: int
    height_px: int
    pt_per_px: float | None
    preview: str  # "browser" | "mathtext" | "placeholder" | "blank"


def _png_size(path: Path) -> tuple[int, int]:
    from PIL import Image

    with Image.open(path) as im:
        return int(im.size[0]), int(im.size[1])


_mathtext_loaded: tuple[Any, Any] | None | bool = False


def _load_mathtext() -> tuple[Any, Any] | None:
    """Import matplotlib mathtext lazily; None when matplotlib is unavailable."""
    global _mathtext_loaded
    if _mathtext_loaded is False:
        try:
            import matplotlib

            matplotlib.use("Agg")
            from matplotlib import mathtext
            from matplotlib.font_manager import FontProperties

            _mathtext_loaded = (mathtext.math_to_image, FontProperties)
        except Exception:  # pragma: no cover - depends on environment
            _mathtext_loaded = None
    return _mathtext_loaded  # type: ignore[return-value]


def _render_mathtext_png(latex: str, png_path: Path) -> tuple[int, int] | None:
    """Render LaTeX with matplotlib mathtext (white background RGB PNG)."""
    loaded = _load_mathtext()
    if loaded is None:
        return None
    math_to_image, font_properties = loaded
    buf = io.BytesIO()
    try:
        math_to_image("$" + latex + "$", buf, prop=font_properties(size=13), dpi=PREVIEW_DPI, format="png")
        buf.seek(0)
        from PIL import Image

        with Image.open(buf) as im:
            rgba = im.convert("RGBA")
            background = Image.new("RGB", rgba.size, (255, 255, 255))
            background.paste(rgba, mask=rgba.split()[3])
            background.save(png_path, format="PNG")
            return int(background.size[0]), int(background.size[1])
    except Exception:
        return None


def _render_placeholder_png(latex: str, png_path: Path) -> tuple[int, int] | None:
    """Last-resort preview: simplified LaTeX text drawn with Pillow."""
    try:
        from docx_equation.mathtype.preview import make_preview_png

        width, height = make_preview_png(latex, png_path, font_size=32)
        return int(width), int(height)
    except Exception:
        return None


def _render_blank_png(png_path: Path) -> tuple[int, int]:
    from PIL import Image

    image = Image.new("RGB", (96, 28), (255, 255, 255))
    image.save(png_path, format="PNG")
    return 96, 28


class _MathTypePreparer:
    """Prepare OLE blobs and preview PNGs for every distinct formula."""

    def __init__(self, workdir: Path, *, chrome_path: str | None = None, render_backend: str = "auto") -> None:
        self.workdir = workdir
        self.workdir.mkdir(parents=True, exist_ok=True)
        backend = (render_backend or "auto").strip().lower()
        self.chrome = find_chromium(chrome_path) if backend in ("auto", "browser") else None
        self.prepared: dict[str, _PreparedEquation | None] = {}
        self.previews: dict[str, int] = {}
        self.warnings: list[str] = []

    def prepare_all(self, formulas: Sequence[tuple[str, bool]]) -> None:
        from docx_equation.api import mathml_to_mtef
        from docx_equation.mathtype.ole import build_mathtype_ole_object

        blobs: dict[str, bytes] = {}
        mathmls: dict[str, str] = {}
        pending: list[str] = []
        for latex, _display in formulas:
            if latex in blobs or latex in self.prepared:
                continue
            try:
                mml = latex_to_mathml(latex)
                mtef = mathml_to_mtef(mml)
                blob = build_mathtype_ole_object(mtef, MATHTYPE_PROG_ID)
            except Exception:
                # Unconvertible formula: the builder keeps the LaTeX text and
                # reports it with page/block context.
                self.prepared[latex] = None
                continue
            blobs[latex] = blob
            mathmls[latex] = mml
            pending.append(latex)

        previews: dict[str, tuple[Path, int, int, float | None, str]] = {}
        if pending and self.chrome:
            previews.update(self._render_with_browser(pending, mathmls))

        png_dir = self.workdir / "png"
        png_dir.mkdir(parents=True, exist_ok=True)
        for index, latex in enumerate(pending):
            if latex in previews:
                continue
            png_path = png_dir / f"equation_{index:04d}.png"
            size = _render_mathtext_png(latex, png_path)
            if size is not None:
                previews[latex] = (png_path, size[0], size[1], MATPLOTLIB_PT_PER_PX, "mathtext")
                continue
            size = _render_placeholder_png(latex, png_path)
            if size is not None:
                previews[latex] = (png_path, size[0], size[1], None, "placeholder")
                continue
            previews[latex] = (png_path, *_render_blank_png(png_path), None, "blank")

        for latex in pending:
            png_path, width, height, pt_per_px, source = previews[latex]
            self.prepared[latex] = _PreparedEquation(
                latex=latex,
                ole_blob=blobs[latex],
                png_path=png_path,
                width_px=width,
                height_px=height,
                pt_per_px=pt_per_px,
                preview=source,
            )
            self.previews[source] = self.previews.get(source, 0) + 1

    def _render_with_browser(
        self, pending: list[str], mathmls: Mapping[str, str]
    ) -> dict[str, tuple[Path, int, int, float | None, str]]:
        from docx_equation.shared.mathml import render_mathml_files

        mml_dir = self.workdir / "mml"
        png_dir = self.workdir / "png"
        mml_dir.mkdir(parents=True, exist_ok=True)
        png_dir.mkdir(parents=True, exist_ok=True)
        for index, latex in enumerate(pending):
            (mml_dir / f"equation_{index:04d}.mml").write_text(mathmls[latex], encoding="utf-8")
        try:
            render_mathml_files(mml_dir, png_dir, chrome_path=self.chrome, font_px=38)
        except Exception:
            self.warnings.append(
                "Không render được ảnh xem trước công thức bằng Chromium; dùng phương án dự phòng."
            )
            return {}
        rendered: dict[str, tuple[Path, int, int, float | None, str]] = {}
        for index, latex in enumerate(pending):
            png_path = png_dir / f"equation_{index:04d}.png"
            if png_path.is_file():
                try:
                    width, height = _png_size(png_path)
                except Exception:
                    continue
                if width > 0 and height > 0:
                    rendered[latex] = (png_path, width, height, None, "browser")
        return rendered


# --------------------------------------------------------------------------
# Table HTML → grid
# --------------------------------------------------------------------------
@dataclass
class _GridCell:
    r: int
    c: int
    rs: int
    cs: int
    text: str
    header: bool
    segments: list[tuple[str, Any]] = field(default_factory=list)


_FIGURE_MARKER_RE = re.compile(r"\[FIGURE:([A-Za-z0-9_\-]+)\]")


def _span_attr(el: etree._Element, name: str) -> int:
    raw = (el.get(name) or "").strip()
    if not raw.isdigit():
        return 1
    return max(1, min(int(raw), 1000))


def _clean_multiline_text(raw: str) -> str:
    lines = [" ".join(ln.split()) for ln in raw.replace("\r\n", "\n").split("\n")]
    # Collapse consecutive blank lines
    out: list[str] = []
    for ln in lines:
        if ln or (out and out[-1] != ""):
            out.append(ln)
    while out and out[-1] == "":
        out.pop()
    return unicodedata.normalize("NFC", "\n".join(out))


def _direct_table_rows(table_el: etree._Element) -> list[etree._Element]:
    rows: list[etree._Element] = []
    for child in table_el:
        if not isinstance(child.tag, str):
            continue
        t = child.tag.lower()
        if t == "tr":
            rows.append(child)
        elif t in {"thead", "tbody", "tfoot"}:
            for tr in child:
                if isinstance(tr.tag, str) and tr.tag.lower() == "tr":
                    rows.append(tr)
    return rows


def _extract_cell_segments(cell: etree._Element) -> tuple[str, list[tuple[str, Any]]]:
    segments: list[tuple[str, Any]] = []
    plain_parts: list[str] = []

    def push_text(s: str | None) -> None:
        if not s:
            return
        cleaned = _clean_multiline_text(s)
        if cleaned:
            segments.append(("text", cleaned))
            plain_parts.append(cleaned)

    push_text(cell.text)
    for child in cell:
        if not isinstance(child.tag, str):
            push_text(child.tail)
            continue
        ctag = child.tag.lower()
        if ctag == "table":
            segments.append(("table", child))
            plain_parts.append(" ".join("".join(child.itertext()).split()))
        else:
            push_text("".join(child.itertext()))
        push_text(child.tail)

    return "\n".join(plain_parts), segments


def _parse_table_element(
    table: etree._Element, warnings: list[str], *, where: str
) -> tuple[int, int, list[_GridCell]] | None:
    rows = _direct_table_rows(table)
    if not rows:
        warnings.append(f"Bảng không có hàng ({where}); bỏ qua bảng.")
        return None
    if len(rows) > _MAX_TABLE_ROWS:
        warnings.append(f"Bảng quá nhiều hàng ({where}); chỉ giữ {_MAX_TABLE_ROWS} hàng đầu.")
        rows = rows[:_MAX_TABLE_ROWS]

    occupied: dict[tuple[int, int], tuple[int, int]] = {}
    origins: list[_GridCell] = []
    max_cols = 0
    for r, tr in enumerate(rows):
        c = 0
        for cell in tr:
            if not isinstance(cell.tag, str):
                continue
            tag = cell.tag.lower()
            if tag not in ("td", "th"):
                continue
            while (r, c) in occupied:
                c += 1
            if c >= _MAX_TABLE_COLS:
                break
            cs = min(_span_attr(cell, "colspan"), _MAX_TABLE_COLS - c)
            rs = min(_span_attr(cell, "rowspan"), len(rows) - r)
            while cs > 1 and any((r + dr, c + dc) in occupied for dr in range(rs) for dc in range(1, cs)):
                cs -= 1
            for dr in range(rs):
                for dc in range(cs):
                    occupied[(r + dr, c + dc)] = (r, c)
            text, segments = _extract_cell_segments(cell)
            origins.append(_GridCell(r, c, rs, cs, text, tag == "th", segments))
            c += cs
        max_cols = max(max_cols, c)
    if max_cols == 0 or not origins:
        warnings.append(f"Bảng rỗng ({where}); bỏ qua bảng.")
        return None
    return len(rows), max_cols, origins


def _parse_table_grid(
    html: str, warnings: list[str], *, where: str
) -> tuple[int, int, list[_GridCell]] | None:
    """Parse sanitized table HTML into (nrows, ncols, cells) with span origins."""
    parser = etree.HTMLParser(remove_comments=True, remove_pis=True, no_network=True, recover=True)
    try:
        root = etree.fromstring(html, parser=parser)
    except (etree.XMLSyntaxError, ValueError):
        warnings.append(f"Bảng không phân tích được ({where}); bỏ qua bảng.")
        return None
    if root is None:
        warnings.append(f"Bảng không phân tích được ({where}); bỏ qua bảng.")
        return None
    tables = root.xpath("//table")
    if not tables and isinstance(root.tag, str) and root.tag.lower() == "table":
        tables = [root]
    if not tables:
        warnings.append(f"Bảng không có thẻ table ({where}); bỏ qua bảng.")
        return None
    return _parse_table_element(tables[0], warnings, where=where)


# --------------------------------------------------------------------------
# Filename helper
# --------------------------------------------------------------------------
_DANGEROUS_FILENAME_RE = re.compile(r'[<>:"/\\|?*\x00-\x1f\x7f]')
_RESERVED_NAMES = {
    "CON",
    "PRN",
    "AUX",
    "NUL",
    *(f"COM{i}" for i in range(1, 10)),
    *(f"LPT{i}" for i in range(1, 10)),
}


def safe_download_name(title: str, standard: FormulaStandard) -> str:
    """``<tên-tài-liệu>-word-equation.docx`` / ``<tên-tài-liệu>-mathtype.docx``.

    Dangerous characters (``< > : " / \\ | ? *`` and control characters) are
    removed, runs of whitespace collapsed, trailing dots/spaces trimmed and
    Windows reserved device names prefixed.  Vietnamese diacritics are kept.
    """
    if standard == "omml":
        suffix = "-word-equation.docx"
    elif standard == "mathtype":
        suffix = "-mathtype.docx"
    else:  # pragma: no cover - guarded by callers
        raise ValueError(f"Chuẩn công thức không hợp lệ: {standard!r}")
    base = unicodedata.normalize("NFC", title or "")
    base = _DANGEROUS_FILENAME_RE.sub(" ", base)
    base = re.sub(r"\s+", " ", base).strip(" .")
    if len(base) > 100:
        base = base[:100].rstrip(" .")
    if not base:
        base = "tai-lieu"
    if base.split(".")[0].strip().upper() in _RESERVED_NAMES:
        base = "tai-lieu-" + base
    return base + suffix


# --------------------------------------------------------------------------
# Document builder
# --------------------------------------------------------------------------
def _new_document(*, title: str, font_name: str, font_size_pt: float) -> DocxDocument:
    doc = Document()
    section = doc.sections[0]
    section.page_width = Mm(PAGE_WIDTH_MM)
    section.page_height = Mm(PAGE_HEIGHT_MM)
    section.left_margin = Cm(MARGIN_CM)
    section.right_margin = Cm(MARGIN_CM)
    section.top_margin = Cm(MARGIN_CM)
    section.bottom_margin = Cm(MARGIN_CM)
    section.header_distance = Cm(0.8)
    section.footer_distance = Cm(0.8)

    normal = doc.styles["Normal"]
    normal.font.name = font_name
    normal.font.size = Pt(font_size_pt)
    rpr = normal.element.get_or_add_rPr()
    rfonts = rpr.get_or_add_rFonts()
    for attr in ("w:ascii", "w:hAnsi", "w:cs", "w:eastAsia"):
        rfonts.set(qn(attr), font_name)
    lang = rpr.find(qn("w:lang"))
    if lang is None:
        lang = OxmlElement("w:lang")
        rpr.append(lang)
    lang.set(qn("w:val"), "vi-VN")
    lang.set(qn("w:eastAsia"), "vi-VN")
    pf = normal.paragraph_format
    pf.space_before = Pt(0)
    pf.space_after = Pt(2)
    pf.line_spacing = 1.08

    cp = doc.core_properties
    cp.title = title or ""
    cp.author = "Chuyển đề sang Word"
    cp.last_modified_by = "Chuyển đề sang Word"
    cp.comments = ""
    return doc


def _set_table_borders(table: Table, *, none: bool) -> None:
    tbl_pr = table._tbl.tblPr
    for old in tbl_pr.findall(qn("w:tblBorders")):
        tbl_pr.remove(old)
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        element = OxmlElement(f"w:{edge}")
        if none:
            element.set(qn("w:val"), "nil")
        else:
            element.set(qn("w:val"), "single")
            element.set(qn("w:sz"), "4")
            element.set(qn("w:space"), "0")
            element.set(qn("w:color"), "000000")
        borders.append(element)
    tbl_pr.insert_element_before(
        borders,
        "w:shd",
        "w:tblLayout",
        "w:tblCellMar",
        "w:tblLook",
        "w:tblCaption",
        "w:tblDescription",
        "w:tblPrChange",
    )


_MISSING = object()


class _DocBuilder:
    def __init__(
        self,
        doc: DocxDocument,
        standard: FormulaStandard,
        *,
        asset_paths: Mapping[str, Path] | None,
        warnings: list[str],
        mathtype: _MathTypePreparer | None = None,
    ) -> None:
        self.doc = doc
        self.standard = standard
        self.asset_paths: dict[str, Path] = dict(asset_paths or {})
        self.warnings = warnings
        self.mathtype = mathtype
        self.formula_total = 0
        self.formula_exported = 0
        self.figure_count = 0
        self._current: Paragraph | None = None
        self._break_before = False
        self._page_index = 0
        self._block_id = ""
        self._omml_cache: dict[str, str | None] = {}
        self._mathtype_index = 0
        self._page_figures: dict[str, Block] = {}
        self._rendered_figure_ids: set[str] = set()

    # ------------------------------------------------------------ helpers
    def _where(self) -> str:
        return f"trang {self._page_index + 1}, khối {self._block_id}"

    @staticmethod
    def _has_content(paragraph: Paragraph) -> bool:
        return any(child.tag != qn("w:pPr") for child in paragraph._p)

    def _new_paragraph(self, alignment: Any = None) -> Paragraph:
        paragraph = self.doc.add_paragraph()
        if alignment is not None:
            paragraph.alignment = alignment
        if self._break_before:
            paragraph.paragraph_format.page_break_before = True
            self._break_before = False
        return paragraph

    def ensure_paragraph(self) -> Paragraph:
        if self._current is None:
            self._current = self._new_paragraph(alignment=getattr(self, "_current_align", None))
        return self._current

    def _break_before_block(self) -> None:
        """A table cannot carry page-break-before: emit a spacer paragraph."""
        if self._break_before:
            spacer = self.doc.add_paragraph()
            spacer.paragraph_format.page_break_before = True
            spacer.paragraph_format.space_before = Pt(0)
            spacer.paragraph_format.space_after = Pt(0)
            self._break_before = False

    # ------------------------------------------------------------- pages
    @staticmethod
    def _is_two_col_header(a: Block, b: Block) -> bool:
        if a.type != "header" or b.type != "header":
            return False
        ax_mid = (a.bbox[0] + a.bbox[2]) / 2.0
        bx_mid = (b.bbox[0] + b.bbox[2]) / 2.0
        y_overlap = min(a.bbox[3], b.bbox[3]) - max(a.bbox[1], b.bbox[1])
        min_h = max(0.001, min(a.bbox[3] - a.bbox[1], b.bbox[3] - b.bbox[1]))
        return (y_overlap / min_h) > 0.25 and abs(ax_mid - bx_mid) > 0.20

    def _render_two_col_header(self, left_blk: Block, right_blk: Block) -> None:
        if (left_blk.bbox[0] + left_blk.bbox[2]) > (right_blk.bbox[0] + right_blk.bbox[2]):
            left_blk, right_blk = right_blk, left_blk
        self._break_before_block()
        table = self.doc.add_table(rows=1, cols=2)
        table.alignment = WD_TABLE_ALIGNMENT.CENTER
        _set_table_borders(table, none=True)
        table.autofit = False
        widths = [Cm(TEXT_WIDTH_CM * 0.44), Cm(TEXT_WIDTH_CM * 0.56)]
        for col, w in zip(table.columns, widths):
            col.width = w
        for cell, blk, w in zip(table.rows[0].cells, (left_blk, right_blk), widths):
            cell.width = w
            self._block_id = blk.id
            self._current_block_type = "header"
            first_p = True
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(2)
            prev_text = ""
            for run in blk.runs:
                if isinstance(run, TextRun):
                    # If two adjacent header TextRuns have no separating space/newline (e.g. "THÀNH PHỐ VINH" + "ĐỀ CHÍNH THỨC"), put on new line.
                    if (
                        not first_p
                        and prev_text
                        and not prev_text.endswith((" ", "\n"))
                        and run.s
                        and not run.s.startswith((" ", "\n", ".", ",", ")"))
                    ):
                        p = cell.add_paragraph()
                        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
                        p.paragraph_format.space_before = Pt(0)
                        p.paragraph_format.space_after = Pt(2)
                    parts = run.s.split("\n")
                    for idx, part in enumerate(parts):
                        if idx > 0:
                            p = cell.add_paragraph()
                            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
                            p.paragraph_format.space_before = Pt(0)
                            p.paragraph_format.space_after = Pt(2)
                        if part:
                            r = p.add_run(part)
                            if run.bold:
                                r.bold = True
                            if run.italic:
                                r.italic = True
                            if run.underline:
                                r.underline = True
                        first_p = False
                    prev_text = run.s
                elif isinstance(run, MathRun):
                    self.formula_total += 1
                    self._write_math(p, run.latex, display=False)
                    first_p = False
                    prev_text = ""
            if first_p:
                p.add_run("")

    @staticmethod
    def _is_bare_page_number(block: Block) -> bool:
        if block.type not in {"footer", "unknown", "paragraph"}:
            return False
        if block.choices or block.table_html or block.figure:
            return False
        if any(isinstance(r, MathRun) for r in block.runs):
            return False
        txt = "".join(r.s for r in block.runs if isinstance(r, TextRun)).strip()
        return bool(re.fullmatch(r"(?:Trang\s*)?\d{1,3}", txt, re.IGNORECASE)) and (
            block.type == "footer" or block.bbox[1] >= 0.85 or block.bbox[3] <= 0.10
        )

    def render_page(self, page: PageIR, *, first: bool, page_breaks: bool = False) -> None:
        self._page_index = page.page_index
        if not first and page_breaks:
            self._break_before = True
        blocks = [b for b in page.blocks if not self._is_bare_page_number(b)]
        self._page_figures = {b.id: b for b in blocks if b.type == "figure" and b.figure is not None}
        self._rendered_figure_ids = set()
        i = 0
        while i < len(blocks):
            self._current = None
            if i + 1 < len(blocks) and self._is_two_col_header(blocks[i], blocks[i + 1]):
                self._render_two_col_header(blocks[i], blocks[i + 1])
                i += 2
                continue
            if blocks[i].type == "figure" and blocks[i].id in self._rendered_figure_ids:
                i += 1
                continue
            self._block_id = blocks[i].id
            self._render_block(blocks[i])
            i += 1
        self._current = None

    def finish(self) -> None:
        body = self.doc.element.body
        last = None
        for child in body.iterchildren():
            if child.tag != qn("w:sectPr"):
                last = child
        if last is not None and last.tag == qn("w:tbl"):
            self.doc.add_paragraph()

    # ------------------------------------------------------------ blocks
    def _block_alignment(self, block: Block) -> Any:
        if block.type in {"header", "footer"}:
            if block.align and block.align in _ALIGN_MAP:
                return _ALIGN_MAP[block.align]
            return WD_ALIGN_PARAGRAPH.CENTER
        plain_len = sum(len(r.s) for r in block.runs if isinstance(r, TextRun))
        # Never justify short lines (e.g. "Câu 2. (2,0 điểm)") — prevents stretched spacing in Word.
        if plain_len < 70:
            if block.align == "center":
                return WD_ALIGN_PARAGRAPH.CENTER
            if block.align == "right":
                return WD_ALIGN_PARAGRAPH.RIGHT
            return WD_ALIGN_PARAGRAPH.LEFT
        if block.align and block.align in _ALIGN_MAP:
            return _ALIGN_MAP[block.align]
        if block.type in {"paragraph", "question"}:
            return WD_ALIGN_PARAGRAPH.JUSTIFY
        return WD_ALIGN_PARAGRAPH.LEFT

    def _render_block(self, block: Block) -> None:
        self._current_align = self._block_alignment(block)
        self._current_block_type = block.type
        if block.type == "choices":
            if block.runs:
                self._write_flow_runs(block.runs)
            self._current = None
            self._render_choices(block)
        elif block.type == "table":
            self._render_table(block)
        elif block.type == "figure":
            self._render_figure(block)
        elif block.runs:
            self._write_flow_runs(block.runs)
        self._current_align = None
        self._current_block_type = ""

    def _render_choices(self, block: Block) -> None:
        choices = block.choices
        if not choices:
            return
        layout = block.choice_layout or (
            "1col" if len(choices) <= 1 else "2col" if len(choices) == 2 else "2x2"
        )
        if layout == "1col":
            for choice in choices:
                paragraph = self._new_paragraph()
                pf = paragraph.paragraph_format
                pf.left_indent = Cm(0.6)
                pf.first_line_indent = Cm(-0.6)
                paragraph.add_run(choice.label + " ")
                self._write_inline_runs(paragraph, choice.runs)
            return

        ncols = 2
        nrows = max(1, math.ceil(len(choices) / ncols))
        self._break_before_block()
        table = self.doc.add_table(rows=nrows, cols=ncols)
        table.alignment = WD_TABLE_ALIGNMENT.LEFT
        _set_table_borders(table, none=True)
        table.autofit = False
        column_width = Cm(TEXT_WIDTH_CM / ncols)
        for column in table.columns:
            column.width = column_width
        for row in table.rows:
            for cell in row.cells:
                cell.width = column_width
        for index, choice in enumerate(choices):
            cell = table.cell(index // ncols, index % ncols)
            paragraph = cell.paragraphs[0]
            paragraph.paragraph_format.space_after = Pt(0)
            paragraph.add_run(choice.label + " ")
            self._write_inline_runs(paragraph, choice.runs)

    def _render_table_into(
        self,
        container: Any,
        parsed: tuple[int, int, list[_GridCell]],
        max_width_cm: float,
        *,
        is_nested: bool = False,
    ) -> None:
        nrows, ncols, cells = parsed
        if not is_nested:
            self._break_before_block()
        table = container.add_table(rows=nrows, cols=ncols)
        try:
            table.style = "Table Grid"
        except Exception:
            pass
        table.alignment = WD_TABLE_ALIGNMENT.CENTER
        table.autofit = False

        # Smart proportional column widths (especially 3-col grading rubrics: Câu | Nội dung | Điểm).
        col_max_len = [1] * ncols
        for gc in cells:
            if gc.cs == 1 and 0 <= gc.c < ncols:
                col_max_len[gc.c] = max(col_max_len[gc.c], len(gc.text.strip()))
        if not is_nested and ncols == 3 and col_max_len[1] >= 4 * max(col_max_len[0], col_max_len[2], 1):
            col_ratios = [0.10, 0.78, 0.12]
        elif is_nested and ncols >= 4:
            # Equal compact columns for nested frequency / dice grid tables
            col_ratios = [1.0 / ncols] * ncols
        else:
            weights = [max(4.0, min(float(x), 80.0)) for x in col_max_len]
            total_w = sum(weights) or 1.0
            col_ratios = [w / total_w for w in weights]
        col_widths = [Cm(max_width_cm * r) for r in col_ratios]
        for col, w in zip(table.columns, col_widths):
            col.width = w

        for gc in cells:
            if gc.rs > 1 or gc.cs > 1:
                target = table.cell(gc.r + gc.rs - 1, gc.c + gc.cs - 1)
                cell = table.cell(gc.r, gc.c).merge(target)
                cell_w_cm = sum(max_width_cm * col_ratios[c] for c in range(gc.c, min(ncols, gc.c + gc.cs)))
                cell.width = Cm(cell_w_cm)
            else:
                cell = table.cell(gc.r, gc.c)
                cell_w_cm = max_width_cm * col_ratios[gc.c]
                cell.width = col_widths[gc.c]
            paragraphs = cell.paragraphs
            for extra in paragraphs[1:]:
                extra._p.getparent().remove(extra._p)
            first_p = paragraphs[0]
            first_p.paragraph_format.space_after = Pt(1)
            used_first = False

            def _next_p(centered: bool = False) -> Paragraph:
                nonlocal used_first
                if not used_first:
                    used_first = True
                    p = first_p
                else:
                    p = cell.add_paragraph()
                p.paragraph_format.space_before = Pt(0)
                p.paragraph_format.space_after = Pt(1)
                if centered or is_nested:
                    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
                return p

            segs = gc.segments if gc.segments else ([("text", gc.text)] if gc.text else [])
            for kind, val in segs:
                if kind == "table":
                    inner_parsed = _parse_table_element(val, self.warnings, where=self._where())
                    if inner_parsed is not None:
                        self._render_table_into(cell, inner_parsed, max(3.0, cell_w_cm - 0.5), is_nested=True)
                        used_first = True
                elif kind == "text" and val:
                    for line in str(val).split("\n"):
                        if not line.strip():
                            continue
                        fig_m = _FIGURE_MARKER_RE.search(line)
                        if fig_m:
                            fid = fig_m.group(1)
                            before = line[: fig_m.start()].strip()
                            after = line[fig_m.end() :].strip()
                            if before:
                                self._write_inline_runs(_next_p(), split_inline_latex_runs([TextRun(s=before, bold=gc.header)]))
                            fig_blk = self._page_figures.get(fid)
                            if fig_blk and fig_blk.figure:
                                fig_path = (
                                    self._resolve_asset(fig_blk.figure.redraw_asset_id)
                                    if fig_blk.figure.redraw_status == "approved" and fig_blk.figure.redraw_asset_id
                                    else None
                                ) or self._resolve_asset(fig_blk.figure.asset_id)
                                if fig_path is not None:
                                    fp = _next_p(centered=True)
                                    fp.add_run().add_picture(str(fig_path), width=Cm(min(cell_w_cm - 0.8, 9.0)))
                                    self.figure_count += 1
                                    self._rendered_figure_ids.add(fid)
                            if after:
                                self._write_inline_runs(_next_p(), split_inline_latex_runs([TextRun(s=after, bold=gc.header)]))
                        else:
                            p = _next_p()
                            cell_runs = split_inline_latex_runs([TextRun(s=line, bold=gc.header)])
                            self._write_inline_runs(p, cell_runs)

    def _render_table(self, block: Block) -> None:
        if not block.table_html:
            return
        parsed = _parse_table_grid(block.table_html, self.warnings, where=self._where())
        if parsed is None:
            return
        self._render_table_into(self.doc, parsed, TEXT_WIDTH_CM, is_nested=False)

    def _resolve_asset(self, asset_id: str) -> Path | None:
        candidate = self.asset_paths.get(asset_id)
        if candidate is None:
            return None
        path = Path(candidate)
        return path if path.is_file() else None

    def _render_figure(self, block: Block) -> None:
        figure = block.figure
        if figure is None:
            return
        path: Path | None = None
        if figure.redraw_status == "approved" and figure.redraw_asset_id:
            path = self._resolve_asset(figure.redraw_asset_id)
        if path is None:
            path = self._resolve_asset(figure.asset_id)
        if path is None:
            self.warnings.append(
                f"Thiếu tệp ảnh cho hình ({self._where()}, asset {figure.asset_id}); bỏ qua hình."
            )
        else:
            paragraph = self._new_paragraph(alignment=WD_ALIGN_PARAGRAPH.CENTER)
            paragraph.paragraph_format.keep_with_next = bool(figure.caption_runs)
            width_cm = self._figure_width_cm(block, path)
            try:
                paragraph.add_run().add_picture(str(path), width=Cm(width_cm))
                self.figure_count += 1
            except Exception as exc:
                self.warnings.append(
                    f"Không chèn được ảnh hình ({self._where()}, asset {figure.asset_id}): {type(exc).__name__}."
                )
                parent = paragraph._p.getparent()
                if parent is not None:
                    parent.remove(paragraph._p)
        if figure.caption_runs:
            caption = self._new_paragraph(alignment=WD_ALIGN_PARAGRAPH.CENTER)
            self._write_inline_runs(caption, figure.caption_runs)

    def _figure_width_cm(self, block: Block, path: Path) -> float:
        x0, _y0, x1, _y1 = block.bbox
        width_cm = (x1 - x0) * TEXT_WIDTH_CM
        if width_cm <= 0:
            width_cm = 0.6 * TEXT_WIDTH_CM
        width_cm = min(max(width_cm, MIN_FIGURE_WIDTH_CM), TEXT_WIDTH_CM)
        try:
            from PIL import Image

            with Image.open(path) as im:
                px_w, px_h = im.size
            if px_w > 0 and px_h > 0:
                height_cm = width_cm * px_h / px_w
                if height_cm > MAX_FIGURE_HEIGHT_CM:
                    width_cm = MAX_FIGURE_HEIGHT_CM * px_w / px_h
        except Exception:
            pass
        return width_cm

    # -------------------------------------------------------------- runs
    def _add_styled_text(self, paragraph: Paragraph, run: TextRun, *, is_first_in_block: bool = False) -> None:
        text = run.s
        if not text:
            return
        btype = getattr(self, "_current_block_type", "")
        has_explicit = run.bold or run.italic or run.underline or getattr(self, "_block_has_explicit_style", False)

        # Smart Vietnamese exam styling fallback when AI did not explicitly set bold/italic.
        if not has_explicit and btype == "footer" and "HẾT" in text.upper():
            r = paragraph.add_run(text)
            r.bold = True
            return

        if not has_explicit and btype == "question" and is_first_in_block:
            # Handle multi-line first run like "Câu 4. (3,0 điểm)\nCho tam giác..."
            lines = text.split("\n")
            first_line = lines[0]
            m = _QUESTION_HEAD_RE.match(first_line)
            if m:
                head_r = paragraph.add_run(m.group(1))
                head_r.bold = True
                rest = m.group(2)
                if rest:
                    pos = 0
                    for pm in _POINTS_PARENS_RE.finditer(rest):
                        if pm.start() > pos:
                            paragraph.add_run(rest[pos:pm.start()])
                        pt_r = paragraph.add_run(pm.group(1))
                        pt_r.italic = True
                        pos = pm.end()
                    if pos < len(rest):
                        paragraph.add_run(rest[pos:])
                if len(lines) > 1:
                    paragraph.add_run("\n" + "\n".join(lines[1:]))
                return

        r = paragraph.add_run(text)
        if run.bold:
            r.bold = True
        if run.italic:
            r.italic = True
        if run.underline:
            r.underline = True

    def _write_flow_runs(self, runs: Iterable[Run]) -> None:
        run_list = list(runs)
        has_text = any(isinstance(r, TextRun) and r.s.strip() for r in run_list)
        # Check if any run already has explicit bold/italic from AI so we don't override AI styling.
        self._block_has_explicit_style = any(
            isinstance(r, TextRun) and (r.bold or r.italic or r.underline) for r in run_list
        )
        for idx, run in enumerate(run_list):
            if isinstance(run, TextRun):
                if not run.s:
                    continue
                # Split on \n into real separate Word paragraphs so Word never stretches lines before \n!
                parts = run.s.split("\n")
                for p_idx, part in enumerate(parts):
                    if p_idx > 0:
                        self._current = None
                    if part:
                        sub_run = TextRun(
                            s=part,
                            bold=run.bold,
                            italic=run.italic,
                            underline=run.underline,
                        )
                        p = self.ensure_paragraph()
                        # Short lines like "Câu 2. (2,0 điểm)" before a newline must be LEFT-aligned.
                        if len(part.strip()) < 70 and p.alignment == WD_ALIGN_PARAGRAPH.JUSTIFY:
                            p.alignment = WD_ALIGN_PARAGRAPH.LEFT
                        self._add_styled_text(p, sub_run, is_first_in_block=(idx == 0 and p_idx == 0))
            elif isinstance(run, MathRun):
                self.formula_total += 1
                # Keep math inline if immediately followed by sentence punctuation (e.g. ". Biết...")
                next_run = run_list[idx + 1] if idx + 1 < len(run_list) else None
                followed_by_punct = (
                    isinstance(next_run, TextRun)
                    and bool(next_run.s)
                    and next_run.s.lstrip()[:1] in {".", ",", ";", ")", ":", "?"}
                )
                effective_display = run.display and not followed_by_punct
                if effective_display:
                    current = self._current
                    if current is not None and not self._has_content(current):
                        current.alignment = WD_ALIGN_PARAGRAPH.CENTER
                        paragraph = current
                    else:
                        paragraph = self._new_paragraph(alignment=WD_ALIGN_PARAGRAPH.CENTER)
                    self._write_math(paragraph, run.latex, display=True)
                    self._current = None
                else:
                    self._write_math(self.ensure_paragraph(), run.latex, display=False)

    def _write_inline_runs(self, paragraph: Paragraph, runs: Iterable[Run]) -> None:
        """Write runs into a fixed paragraph (table cells, captions, choices)."""
        for run in runs:
            if isinstance(run, TextRun):
                if run.s:
                    self._add_styled_text(paragraph, run, is_first_in_block=False)
            elif isinstance(run, MathRun):
                self.formula_total += 1
                self._write_math(paragraph, run.latex, display=False)

    def _write_math(self, paragraph: Paragraph, latex: str, *, display: bool) -> None:
        if self.standard == "omml":
            ok = self._write_omml(paragraph, latex, display=display)
        else:
            ok = self._write_mathtype(paragraph, latex, display=display)
        if ok:
            self.formula_exported += 1
            return
        paragraph.add_run(latex)
        label = "OMML" if self.standard == "omml" else "MathType"
        self.warnings.append(
            f"Công thức không chuyển được sang {label} ({self._where()}): {latex} — giữ nguyên dạng chữ LaTeX."
        )

    def _write_omml(self, paragraph: Paragraph, latex: str, *, display: bool) -> bool:
        xml = self._omml_cache.get(latex, _MISSING)
        if xml is _MISSING:
            try:
                element = latex_to_omml_element(latex)
                xml = etree.tostring(element, encoding="unicode")
            except Exception:
                xml = None
            self._omml_cache[latex] = xml  # type: ignore[assignment]
        if not xml:
            return False
        if display:
            wrapper = parse_xml(f'<m:oMathPara xmlns:m="{M_NS}">{xml}</m:oMathPara>')
            paragraph._p.append(wrapper)
        else:
            paragraph._p.append(parse_xml(xml))
        return True

    def _write_mathtype(self, paragraph: Paragraph, latex: str, *, display: bool) -> bool:
        if self.mathtype is None:
            return False
        prepared = self.mathtype.prepared.get(latex)
        if prepared is None:
            return False
        from docx_equation.mathtype.ooxml import make_object_run

        image_rid, _image = self.doc.part.get_or_add_image(str(prepared.png_path))
        package = self.doc.part.package
        partname = package.next_partname("/word/embeddings/oleObject%d.bin")
        ole_part = Part(partname, CT.OFC_OLE_OBJECT, prepared.ole_blob, package)
        ole_rid = self.doc.part.relate_to(ole_part, RT.OLE_OBJECT)
        self._mathtype_index += 1
        run_el = make_object_run(
            image_rid,
            ole_rid,
            prepared.width_px,
            prepared.height_px,
            index=self._mathtype_index,
            display=display,
            prog_id=MATHTYPE_PROG_ID,
            preview_pt_per_px=prepared.pt_per_px,
        )
        paragraph._p.append(parse_xml(etree.tostring(run_el, encoding="unicode")))
        return True


# --------------------------------------------------------------------------
# Post-export verification
# --------------------------------------------------------------------------
def libreoffice_check(path: str | Path, timeout: int = 120) -> str:
    """Optional: convert with LibreOffice headless when ``soffice`` exists."""
    executable = shutil.which("soffice") or shutil.which("libreoffice")
    if not executable:
        return "not_available"
    source = Path(path)
    try:
        with tempfile.TemporaryDirectory(prefix="cdsw_lo_") as tmp:
            proc = subprocess.run(
                [executable, "--headless", "--convert-to", "pdf", "--outdir", tmp, str(source)],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=timeout,
                check=False,
            )
            pdf = Path(tmp) / (source.stem + ".pdf")
            if proc.returncode == 0 and pdf.is_file() and pdf.stat().st_size > 0:
                return "ok"
            return f"failed (exit {proc.returncode})"
    except Exception as exc:  # pragma: no cover - depends on environment
        return f"failed ({type(exc).__name__})"


def verify_docx(
    path: str | Path,
    *,
    expected_formulas: int,
    standard: FormulaStandard,
    expected_figures: int | None = None,
    check_libreoffice: bool = False,
) -> dict[str, Any]:
    """Reopen the DOCX and check formulas against the IR count (spec §11).

    ``drawing_images`` counts DrawingML pictures (figures only), and
    ``preview_images`` counts VML ``v:imagedata`` (the preview image inside a
    MathType ``<w:object>`` run).  OMML: ``m:oMath`` count must equal
    ``expected_formulas``, no OLE object and no preview image may exist.
    MathType: every formula must be an ``Equation.DSMT*`` OLE object with a
    valid CFB ``Equation Native`` stream plus exactly one preview image, no
    ``m:oMath``.  Figures must be DrawingML pictures; any other picture means
    a formula was turned into an image (constraint C9).
    """
    source = Path(path)
    info: dict[str, Any] = {
        "ok": False,
        "standard": standard,
        "expected_formulas": int(expected_formulas),
        "expected_figures": expected_figures,
        "omml_equations": 0,
        "ole_objects": 0,
        "ole_parts": 0,
        "ole_valid_cfb": 0,
        "drawing_images": 0,
        "preview_images": 0,
        "python_docx_opens": False,
        "libreoffice": "not_checked",
        "problems": [],
    }
    problems: list[str] = info["problems"]
    ns = {"m": M_NS, "w": W_NS, "o": O_NS, "v": V_NS}
    try:
        with zipfile.ZipFile(source) as zf:
            names = zf.namelist()
            root = etree.fromstring(zf.read("word/document.xml"))
            info["omml_equations"] = len(root.xpath(".//m:oMath", namespaces=ns))
            ole_objects = root.xpath(".//o:OLEObject", namespaces=ns)
            info["ole_objects"] = sum(
                1 for obj in ole_objects if (obj.get("ProgID") or "").startswith("Equation.DSMT")
            )
            info["all_ole_objects"] = len(ole_objects)
            info["drawing_images"] = len(root.xpath(".//w:drawing", namespaces=ns))
            info["preview_images"] = len(root.xpath(".//v:imagedata", namespaces=ns))
            ole_names = [
                name for name in names if name.startswith("word/embeddings/") and name.endswith(".bin")
            ]
            info["ole_parts"] = len(ole_names)
            valid = 0
            try:
                import olefile
            except Exception:  # pragma: no cover - dependency is pinned
                olefile = None  # type: ignore[assignment]
            for name in ole_names:
                data = zf.read(name)
                if data[:8] != b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" or olefile is None:
                    continue
                try:
                    with olefile.OleFileIO(io.BytesIO(data)) as ole:
                        if ole.exists("Equation Native"):
                            valid += 1
                except Exception:
                    continue
            info["ole_valid_cfb"] = valid
    except Exception as exc:
        problems.append(f"Không mở được tệp DOCX: {type(exc).__name__}")
        return info

    try:
        reopened = Document(str(source))
        info["python_docx_opens"] = True
        info["paragraphs"] = len(reopened.paragraphs)
        info["tables"] = len(reopened.tables)
    except Exception as exc:
        problems.append(f"python-docx không mở được tệp: {type(exc).__name__}")

    expected = int(expected_formulas)
    figures = expected_figures
    if standard == "omml":
        if info["omml_equations"] != expected:
            problems.append(f"Số công thức OMML ({info['omml_equations']}) khác IR ({expected}).")
        if info["ole_objects"]:
            problems.append("Bản OMML không được chứa OLE MathType.")
        if info["preview_images"]:
            problems.append("Bản OMML không được chứa ảnh VML (công thức có thể đã thành ảnh).")
        if figures is not None and info["drawing_images"] != int(figures):
            problems.append(
                f"Số ảnh DrawingML ({info['drawing_images']}) khác số hình trong IR ({int(figures)}) "
                "— có ảnh không phải hình vẽ (công thức có thể đã thành ảnh)."
            )
    else:
        if info["ole_objects"] != expected:
            problems.append(f"Số OLE MathType ({info['ole_objects']}) khác IR ({expected}).")
        if info["ole_parts"] != info["ole_objects"]:
            problems.append("Số tệp OLE nhúng khác số đối tượng OLE trong tài liệu.")
        if info["ole_valid_cfb"] != info["ole_objects"]:
            problems.append("Có tệp OLE không chứa stream Equation Native hợp lệ.")
        if info["omml_equations"]:
            problems.append("Bản MathType không được chứa OMML.")
        if figures is not None and info["drawing_images"] != int(figures):
            problems.append(
                f"Số ảnh DrawingML ({info['drawing_images']}) khác số hình trong IR ({int(figures)})."
            )
        if info["preview_images"] != info["ole_objects"]:
            problems.append(
                "Ảnh preview công thức không khớp số OLE (công thức có thể đã thành ảnh)."
            )

    if check_libreoffice:
        info["libreoffice"] = libreoffice_check(source)

    info["ok"] = not problems and bool(info["python_docx_opens"])
    return info


# --------------------------------------------------------------------------
# Public entry point
# --------------------------------------------------------------------------
@dataclass
class ExportResult:
    path: Path
    standard: FormulaStandard
    formula_total: int
    formula_exported: int
    warnings: list[str] = field(default_factory=list)
    verification: dict[str, Any] = field(default_factory=dict)
    previews: dict[str, int] = field(default_factory=dict)

    @property
    def formula_failed(self) -> int:
        return self.formula_total - self.formula_exported

    @property
    def ok(self) -> bool:
        return bool(self.verification.get("ok", False))


def _collect_formulas(pages: Sequence[PageIR]) -> list[tuple[str, bool]]:
    """Distinct LaTeX strings in reading order (with whether any use is display)."""
    seen: dict[str, bool] = {}

    def add(runs: Iterable[Run]) -> None:
        for run in runs:
            if isinstance(run, MathRun):
                seen[run.latex] = seen.get(run.latex, False) or bool(run.display)

    for page in pages:
        for block in page.blocks:
            add(block.runs)
            for choice in block.choices:
                add(choice.runs)
            if block.figure is not None:
                add(block.figure.caption_runs)
            if block.table_html and ("$" in block.table_html or "\\" in block.table_html):
                try:
                    root = etree.fromstring(block.table_html.encode("utf-8"))
                    for cell in root.xpath(".//th | .//td"):
                        txt = "".join(cell.itertext())
                        if txt and ("$" in txt or "\\" in txt):
                            add(split_inline_latex_runs([TextRun(s=txt)]))
                except Exception:
                    pass
    return list(seen.items())


def export_docx(
    pages: Sequence[PageIR],
    output_path: str | Path,
    *,
    standard: FormulaStandard,
    title: str = "",
    asset_paths: Mapping[str, Path] | None = None,
    font_name: str = DEFAULT_FONT_NAME,
    font_size_pt: float = DEFAULT_FONT_SIZE_PT,
    verify: bool = True,
    work_dir: str | Path | None = None,
    render_backend: str = "auto",
    chrome_path: str | None = None,
    check_libreoffice: bool = False,
    page_breaks: bool = False,
) -> ExportResult:
    """Export one or more IR pages to a DOCX using the given formula standard.

    ``asset_paths`` maps ``figure.asset_id`` / ``redraw_asset_id`` to files on
    disk.  ``work_dir`` keeps MathType preview PNGs (a temporary directory is
    used and removed when omitted).  ``verify=True`` reopens the saved file and
    compares equation counts with the IR.
    """
    if standard not in STANDARDS:
        raise ValueError(f"Chuẩn công thức không hợp lệ: {standard!r}")
    page_list = [normalize_page_ir_latex(page) for page in pages]
    destination = Path(output_path)
    destination.parent.mkdir(parents=True, exist_ok=True)
    warnings: list[str] = []
    previews: dict[str, int] = {}

    own_tmp: tempfile.TemporaryDirectory[str] | None = None
    preparer: _MathTypePreparer | None = None
    if standard == "mathtype":
        if work_dir is None:
            own_tmp = tempfile.TemporaryDirectory(prefix="cdsw_mt_")
            workdir = Path(own_tmp.name)
        else:
            workdir = Path(work_dir)
        preparer = _MathTypePreparer(workdir, chrome_path=chrome_path, render_backend=render_backend)
        preparer.prepare_all(_collect_formulas(page_list))
        warnings.extend(preparer.warnings)
        previews = dict(preparer.previews)

    try:
        doc = _new_document(title=title, font_name=font_name, font_size_pt=font_size_pt)
        builder = _DocBuilder(
            doc,
            standard,
            asset_paths=asset_paths,
            warnings=warnings,
            mathtype=preparer,
        )
        for index, page in enumerate(page_list):
            builder.render_page(page, first=index == 0, page_breaks=page_breaks)
        builder.finish()
        doc.save(str(destination))
    finally:
        if own_tmp is not None:
            own_tmp.cleanup()

    expected = sum(page.formula_count() for page in page_list)
    if builder.formula_total != expected:
        warnings.append(
            f"Số công thức đã ghi ({builder.formula_total}) khác số công thức trong IR ({expected})."
        )
    verification: dict[str, Any] = {}
    if verify:
        verification = verify_docx(
            destination,
            expected_formulas=expected,
            standard=standard,
            expected_figures=builder.figure_count,
            check_libreoffice=check_libreoffice,
        )
    return ExportResult(
        path=destination,
        standard=standard,
        formula_total=builder.formula_total,
        formula_exported=builder.formula_exported,
        warnings=warnings,
        verification=verification,
        previews=previews,
    )


def export_omml(pages: Sequence[PageIR], output_path: str | Path, **kwargs: Any) -> ExportResult:
    """Convenience wrapper: export with Word Equation (OMML) formulas."""
    kwargs.pop("standard", None)
    return export_docx(pages, output_path, standard="omml", **kwargs)


def export_mathtype(pages: Sequence[PageIR], output_path: str | Path, **kwargs: Any) -> ExportResult:
    """Convenience wrapper: export with MathType OLE (Equation.DSMT4) formulas."""
    kwargs.pop("standard", None)
    return export_docx(pages, output_path, standard="mathtype", **kwargs)


__all__ = [
    "DEFAULT_FONT_NAME",
    "DEFAULT_FONT_SIZE_PT",
    "ExportResult",
    "FormulaStandard",
    "STANDARDS",
    "export_docx",
    "export_mathtype",
    "export_omml",
    "find_chromium",
    "latex_to_mathml",
    "latex_to_omml_element",
    "libreoffice_check",
    "safe_download_name",
    "verify_docx",
]
