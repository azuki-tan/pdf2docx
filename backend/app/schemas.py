"""Pydantic schemas: the IR (spec §8) and small shared API models.

The IR is the single source of truth for the editor and DOCX export, so it is
validated on every write (pipeline output, teacher edits).  Rules enforced
here:

- ``schema_version`` is ``1``; ``bbox`` is ``[x_min, y_min, x_max, y_max]``
  normalised to 0..1 with top-left origin and ``x_max >= x_min``.
- Formulas are stored as LaTeX strings, never as images.
- Text is Unicode NFC (Vietnamese diacritics preserved); control characters
  other than newline/tab are rejected.
- ``table_html`` only keeps ``table/thead/tbody/tr/th/td`` with integer
  ``rowspan``/``colspan``; everything else (scripts, styles, attributes) is
  removed by :func:`sanitize_table_html` before storage.
- ``needs_review=True`` requires a short Vietnamese ``review_reason``.
- Blocks are kept in reading order; question numbering is never rewritten.
"""
from __future__ import annotations

import json
import re
import unicodedata
from typing import Annotated, Literal, Union

from lxml import etree
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

SCHEMA_VERSION = 1

BlockType = Literal[
    "header",
    "paragraph",
    "question",
    "choices",
    "table",
    "figure",
    "handwriting",
    "footer",
    "unknown",
]

PageMode = Literal["clean_exam", "restore_clean", "handwriting", "auto"]

RedrawStatus = Literal["none", "pending", "approved", "rejected"]

ChoiceLayout = Literal["1col", "2col", "2x2"]
TextAlign = Literal["left", "center", "right", "justify"]

_ALLOWED_TABLE_TAGS = {"table", "thead", "tbody", "tr", "th", "td"}
_TABLE_SPAN_ATTRS = {"rowspan", "colspan"}
_DROP_SUBTREES = {"script", "style", "template", "noscript", "iframe", "object", "embed", "svg", "math"}
_DROP_BLOCK_RE = re.compile(
    r"<(script|style|template|noscript|iframe|object|embed|svg|math)\b[^>]*>.*?</\1\s*>",
    re.IGNORECASE | re.DOTALL,
)
_DROP_OPEN_RE = re.compile(
    r"<(script|style|template|noscript|iframe|object|embed|svg|math)\b[^>]*>.*$",
    re.IGNORECASE | re.DOTALL,
)
_CONTROL_CHARS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_MAX_SPAN = 1000


def nfc(value: str) -> str:
    return unicodedata.normalize("NFC", value)


def _check_text(value: str, *, field: str) -> str:
    value = nfc(value)
    if _CONTROL_CHARS.search(value):
        raise ValueError(f"{field} chứa ký tự điều khiển không hợp lệ")
    return value


# --------------------------------------------------------------------------
# Table HTML sanitizer
# --------------------------------------------------------------------------
def _infer_run_kinds(data: object) -> object:
    """Fill a missing run ``t`` from its keys (tolerant model output).

    Model output occasionally omits ``"t"`` on a run; ``latex`` implies a math
    run and ``s`` implies a text run.  Explicit values are never changed.
    """
    if not isinstance(data, dict):
        return data

    def fix_runs(runs: object) -> None:
        if not isinstance(runs, list):
            return
        for run in runs:
            if isinstance(run, dict) and "t" not in run:
                if "latex" in run:
                    run["t"] = "math"
                elif "s" in run:
                    run["t"] = "text"

    blocks = data.get("blocks")
    if isinstance(blocks, list):
        for block in blocks:
            if not isinstance(block, dict):
                continue
            fix_runs(block.get("runs"))
            choices = block.get("choices")
            if isinstance(choices, list):
                for choice in choices:
                    if isinstance(choice, dict):
                        fix_runs(choice.get("runs"))
            figure = block.get("figure")
            if isinstance(figure, dict):
                fix_runs(figure.get("caption_runs"))
    return data


def _span_value(raw: str | None) -> int:
    if raw is None:
        return 1
    raw = raw.strip()
    if not raw.isdigit():
        return 1
    value = int(raw)
    if value < 1:
        return 1
    return min(value, _MAX_SPAN)


def sanitize_table_html(html: str) -> str:
    """Return a safe subset of an HTML table.

    Only ``table/thead/tbody/tr/th/td`` survive, with ``rowspan``/``colspan``
    integer attributes on cells (``tr`` keeps no attributes).  Text content is
    kept as plain text; any script/style subtree is dropped entirely.  The
    result is always rebuilt from scratch so no attribute, event handler,
    comment or foreign namespace leaks through.

    Raises ``ValueError`` when no ``<table>`` element is present.
    """
    if not isinstance(html, str) or not html.strip():
        raise ValueError("table_html rỗng")
    # Strip dangerous subtrees textually first: libxml2's HTML parser does not
    # keep a <script>/<style> inside a cell, it hoists following text outside.
    cleaned = html
    for _ in range(8):
        nxt = _DROP_BLOCK_RE.sub("", cleaned)
        if nxt == cleaned:
            break
        cleaned = nxt
    cleaned = _DROP_OPEN_RE.sub("", cleaned)
    if not cleaned.strip():
        raise ValueError("table_html rỗng")
    parser = etree.HTMLParser(remove_comments=True, remove_pis=True, huge_tree=False, no_network=True)
    try:
        # Pass str (not bytes): libxml2 would otherwise guess latin-1 for a
        # bytes buffer without a meta charset and corrupt Vietnamese text.
        root = etree.fromstring(cleaned, parser=parser)
    except (etree.XMLSyntaxError, ValueError) as exc:  # pragma: no cover - lxml tolerant
        raise ValueError("table_html không phân tích được") from exc
    if root is None:
        raise ValueError("table_html không phân tích được")

    source_tables = root.xpath("//table")
    if not source_tables:
        raise ValueError("table_html không có thẻ table")
    source = source_tables[0]

    def _append_text(dst: etree._Element, text: str) -> None:
        if not text:
            return
        if len(dst):
            last = dst[-1]
            last.tail = (last.tail or "") + text
        else:
            dst.text = (dst.text or "") + text

    def _copy_table(src_tbl: etree._Element, *, depth: int) -> etree._Element:
        tbl_out = etree.Element("table")

        def copy_row(tr: etree._Element, parent: etree._Element) -> None:
            new_tr = etree.SubElement(parent, "tr")
            for cell in tr:
                if not isinstance(cell.tag, str):
                    continue
                tag = cell.tag.lower()
                if tag not in {"td", "th"}:
                    continue
                new_cell = etree.SubElement(new_tr, tag)
                for attr in ("rowspan", "colspan"):
                    if attr in cell.attrib:
                        value = _span_value(cell.attrib.get(attr))
                        if value != 1:
                            new_cell.set(attr, str(value))
                _copy_cell_content(cell, new_cell, depth=depth)

        for child in src_tbl:
            if not isinstance(child.tag, str):
                continue
            tag = child.tag.lower()
            if tag in {"thead", "tbody", "tfoot"}:
                section = etree.SubElement(tbl_out, "thead" if tag == "thead" else "tbody")
                for tr in child:
                    if isinstance(tr.tag, str) and tr.tag.lower() == "tr":
                        copy_row(tr, section)
            elif tag == "tr":
                copy_row(child, tbl_out)
        return tbl_out

    def _copy_cell_content(src: etree._Element, dst: etree._Element, *, depth: int) -> None:
        if src.text:
            _append_text(dst, src.text)
        for child in src:
            if not isinstance(child.tag, str):
                if child.tail:
                    _append_text(dst, child.tail)
                continue
            ctag = child.tag.lower()
            if ctag in _DROP_SUBTREES:
                if child.tail:
                    _append_text(dst, child.tail)
                continue
            if ctag == "table" and depth == 0:
                inner = _copy_table(child, depth=1)
                if len(inner) > 0:
                    dst.append(inner)
                if child.tail:
                    _append_text(dst, child.tail)
                continue
            if ctag == "br":
                _append_text(dst, "\n")
                if child.tail:
                    _append_text(dst, child.tail)
                continue
            if ctag in {"p", "div", "tr", "li"}:
                _append_text(dst, "\n")
                _copy_cell_content(child, dst, depth=depth)
                _append_text(dst, "\n")
                if child.tail:
                    _append_text(dst, child.tail)
                continue
            if ctag in {"td", "th"}:
                _append_text(dst, " | ")
                _copy_cell_content(child, dst, depth=depth)
                if child.tail:
                    _append_text(dst, child.tail)
                continue
            _copy_cell_content(child, dst, depth=depth)
            if child.tail:
                _append_text(dst, child.tail)

    out = _copy_table(source, depth=0)
    if len(out) == 0:
        raise ValueError("table_html không có hàng nào")
    result = etree.tostring(out, encoding="unicode", method="html")
    return result


# --------------------------------------------------------------------------
# Runs
# --------------------------------------------------------------------------
class TextRun(BaseModel):
    model_config = ConfigDict(extra="forbid")

    t: Literal["text"] = "text"
    s: str = ""
    bold: bool = False
    italic: bool = False
    underline: bool = False

    @field_validator("s")
    @classmethod
    def _norm(cls, v: str) -> str:
        return _check_text(v, field="runs.s")


class MathRun(BaseModel):
    model_config = ConfigDict(extra="forbid")

    t: Literal["math"] = "math"
    latex: str
    display: bool = False

    @field_validator("latex")
    @classmethod
    def _norm(cls, v: str) -> str:
        v = _check_text(v, field="runs.latex").strip()
        if not v:
            raise ValueError("công thức rỗng (runs.latex)")
        return v


Run = Annotated[Union[TextRun, MathRun], Field(discriminator="t")]


class Choice(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str
    runs: list[Run] = Field(default_factory=list)

    @field_validator("label")
    @classmethod
    def _norm(cls, v: str) -> str:
        v = _check_text(v, field="choices.label").strip()
        if not v:
            raise ValueError("nhãn đáp án rỗng")
        return v


class Figure(BaseModel):
    model_config = ConfigDict(extra="forbid")

    asset_id: str
    redraw_asset_id: str | None = None
    redraw_status: RedrawStatus = "none"
    caption_runs: list[Run] = Field(default_factory=list)


class Provenance(BaseModel):
    model_config = ConfigDict(extra="forbid")

    engine: str = ""
    prompt_version: str = ""
    task_id: str | None = None
    # Set when AI_MODEL_FALLBACK answered instead of the role model (spec §10.3).
    fallback: bool = False


class Block(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    type: BlockType
    bbox: list[float]
    confidence: float = Field(ge=0.0, le=1.0)
    needs_review: bool = False
    review_reason: str | None = None
    runs: list[Run] = Field(default_factory=list)
    choices: list[Choice] = Field(default_factory=list)
    choice_layout: ChoiceLayout | None = None
    align: TextAlign | None = None
    table_html: str | None = None
    figure: Figure | None = None
    provenance: Provenance = Field(default_factory=Provenance)

    @field_validator("id")
    @classmethod
    def _norm_id(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("block.id rỗng")
        return v

    @field_validator("bbox")
    @classmethod
    def _check_bbox(cls, v: list[float]) -> list[float]:
        if len(v) != 4:
            raise ValueError("bbox phải có 4 số [x_min, y_min, x_max, y_max]")
        x0, y0, x1, y1 = v
        for n in v:
            if not (0.0 <= n <= 1.0):
                raise ValueError("bbox phải chuẩn hoá trong khoảng 0..1")
        if x1 < x0 or y1 < y0:
            raise ValueError("bbox có x_max < x_min hoặc y_max < y_min")
        return [float(n) for n in v]

    @field_validator("review_reason")
    @classmethod
    def _norm_reason(cls, v: str | None) -> str | None:
        if v is None:
            return None
        v = _check_text(v, field="review_reason").strip()
        return v or None

    @field_validator("table_html")
    @classmethod
    def _sanitize_table(cls, v: str | None) -> str | None:
        if v is None:
            return None
        if not v.strip():
            return None
        return sanitize_table_html(v)

    @model_validator(mode="after")
    def _check_review(self) -> "Block":
        if self.needs_review and not (self.review_reason or "").strip():
            raise ValueError("block needs_review=true bắt buộc có review_reason tiếng Việt")
        if self.type == "table" and self.table_html is None:
            raise ValueError("block type=table bắt buộc có table_html")
        if self.type == "figure" and self.figure is None:
            raise ValueError("block type=figure bắt buộc có figure")
        if self.choices and self.choice_layout is None:
            self.choice_layout = "1col" if len(self.choices) <= 1 else (
                "2col" if len(self.choices) == 2 else "2x2"
            )
        return self


class PageIR(BaseModel):
    model_config = ConfigDict(extra="forbid")

    schema_version: Literal[1] = SCHEMA_VERSION
    page_index: int = Field(ge=0)
    size_pt: list[float]
    mode: PageMode
    blocks: list[Block] = Field(default_factory=list)

    @field_validator("size_pt")
    @classmethod
    def _check_size(cls, v: list[float]) -> list[float]:
        if len(v) != 2 or v[0] <= 0 or v[1] <= 0:
            raise ValueError("size_pt phải là [rộng, cao] dương (đơn vị pt)")
        return [float(v[0]), float(v[1])]

    @model_validator(mode="after")
    def _unique_ids(self) -> "PageIR":
        seen: set[str] = set()
        for b in self.blocks:
            if b.id in seen:
                raise ValueError(f"block.id trùng lặp: {b.id}")
            seen.add(b.id)
        return self

    # ------------------------------------------------------------ helpers
    def review_blocks(self) -> list[Block]:
        return [b for b in self.blocks if b.needs_review]

    def formula_count(self) -> int:
        """Number of math runs that will become equation objects in DOCX."""
        total = 0
        for b in self.blocks:
            total += sum(1 for r in b.runs if isinstance(r, MathRun))
            for c in b.choices:
                total += sum(1 for r in c.runs if isinstance(r, MathRun))
            if b.figure is not None:
                total += sum(1 for r in b.figure.caption_runs if isinstance(r, MathRun))
            if b.table_html and ("$" in b.table_html or "\\" in b.table_html):
                try:
                    root = etree.fromstring(b.table_html.encode("utf-8"))
                    for cell in root.xpath(".//th | .//td"):
                        txt = "".join(cell.itertext())
                        if txt and ("$" in txt or "\\" in txt):
                            total += sum(
                                1 for r in split_inline_latex_runs([TextRun(s=txt)]) if isinstance(r, MathRun)
                            )
                except Exception:
                    pass
        return total

    def to_json(self) -> str:
        return self.model_dump_json()


def validate_ir(data: dict | str) -> PageIR:
    """Validate raw JSON (dict or str) into a PageIR; raises pydantic ValidationError."""
    if isinstance(data, str):
        data = json.loads(data)
    return PageIR.model_validate(_infer_run_kinds(data))


# --------------------------------------------------------------------------
# Inline LaTeX splitter (defensive post-processor for AI text runs)
# --------------------------------------------------------------------------
_INLINE_LATEX_RE = re.compile(
    r"(?:"
    r"\$\$(.+?)\$\$"
    r"|\\\[(.+?)\\\]"
    r"|\$([^$\n]+?)\$"
    r"|\\\((.+?)\\\)"
    r"|(\\frac\s*\{[^{}]*\}\s*\{[^{}]*\})"
    r"|(\\sqrt(?:\[[^\]]*\])?\s*\{[^{}]*\})"
    r"|(\\(?:widehat|widetilde|overline|underline|overrightarrow|vec)\s*\{[^{}]*\})"
    r"|(\\(?:Delta|pi|alpha|beta|gamma|theta|varphi|omega|infty|pm|mp|times|cdot|div|le|leq|ge|geq|ne|neq|approx|equiv|in|notin|subset|cup|cap|forall|exists|Rightarrow|Leftrightarrow|angle|perp|parallel)\b(?:\s*[A-Z]{1,4}\b)?)"
    r")",
    re.DOTALL,
)


def split_inline_latex_runs(runs: list[Run]) -> list[Run]:
    """Split raw LaTeX expressions mistakenly placed inside TextRun into MathRun."""
    out: list[Run] = []
    for run in runs:
        if not isinstance(run, TextRun) or ("\\" not in run.s and "$" not in run.s):
            out.append(run)
            continue

        text = run.s
        pos = 0
        for m in _INLINE_LATEX_RE.finditer(text):
            start, end = m.span()
            if start > pos:
                chunk = text[pos:start]
                if chunk:
                    out.append(
                        TextRun(s=chunk, bold=run.bold, italic=run.italic, underline=run.underline)
                    )
            is_display = bool(m.group(1) or m.group(2))
            latex = next((g for g in m.groups() if g is not None), "").strip()
            if latex:
                out.append(MathRun(latex=latex, display=is_display))
            pos = end

        if pos < len(text):
            tail = text[pos:]
            if tail:
                out.append(
                    TextRun(s=tail, bold=run.bold, italic=run.italic, underline=run.underline)
                )
    return out


def normalize_page_ir_latex(ir: PageIR) -> PageIR:
    """Return a copy of ``ir`` with any raw LaTeX inside TextRuns promoted to MathRuns."""
    new_blocks: list[Block] = []
    for b in ir.blocks:
        b_copy = b.model_copy(deep=True)
        b_copy.runs = split_inline_latex_runs(b_copy.runs)
        for ch in b_copy.choices:
            ch.runs = split_inline_latex_runs(ch.runs)
        if b_copy.figure is not None:
            b_copy.figure.caption_runs = split_inline_latex_runs(b_copy.figure.caption_runs)
        new_blocks.append(b_copy)
    return ir.model_copy(update={"blocks": new_blocks})
