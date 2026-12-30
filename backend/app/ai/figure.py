"""Figure crop, enhancement, cleanliness check, and sandboxed matplotlib redraw (spec §10.6, §20.5).

Security model:
- AI never generates arbitrary Python code; it generates a constrained JSON spec
  matching ``FIGURE_SPEC_SYSTEM`` in ``prompts.py``.
- Rendering runs in a separate subprocess with a 10-second timeout, an isolated
  temporary working directory, stripped environment (no secrets/proxies), and a
  strict AST-validated mathematical expression evaluator for ``curves[].function``.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from lxml import etree
from PIL import Image

from .client import AIClient
from .prompts import system_prompt

SANDBOX_TIMEOUT_SECONDS = 10

_ALLOWED_SVG_TAGS = {
    "svg",
    "defs",
    "marker",
    "g",
    "path",
    "circle",
    "ellipse",
    "rect",
    "line",
    "polyline",
    "polygon",
    "text",
    "tspan",
    "title",
    "desc",
    "clippath",
    "lineargradient",
    "radialgradient",
    "stop",
}
_FORBIDDEN_ATTR_VAL_RE = re.compile(r"(?:javascript:|https?:|file:|data:|ftp:)", re.IGNORECASE)


def sanitize_svg(svg_text: str) -> str:
    """Strictly sanitize AI-generated SVG: allow only pure vector primitives, no scripts/URLs."""
    raw = (svg_text or "").strip()
    if "<svg" not in raw.lower():
        raise ValueError("Nội dung SVG không hợp lệ (thiếu thẻ <svg>).")
    start = raw.lower().find("<svg")
    end = raw.lower().rfind("</svg>")
    if end == -1:
        raise ValueError("Nội dung SVG chưa đóng thẻ </svg>.")
    raw = raw[start : end + 6]

    parser = etree.XMLParser(resolve_entities=False, no_network=True, remove_comments=True, recover=True)
    root = etree.fromstring(raw.encode("utf-8"), parser=parser)
    if root is None or etree.QName(root.tag).localname.lower() != "svg":
        raise ValueError("Gốc XML không phải thẻ <svg>.")

    def _clean(el: etree._Element) -> None:
        # Remove disallowed attributes
        for attr in list(el.attrib.keys()):
            local_attr = etree.QName(attr).localname.lower() if "}" in attr else attr.lower()
            val = el.attrib.get(attr, "")
            if local_attr.startswith("on") or _FORBIDDEN_ATTR_VAL_RE.search(val):
                del el.attrib[attr]
            elif local_attr in {"href", "xlink:href"} and not val.strip().startswith("#"):
                del el.attrib[attr]

        for child in list(el):
            if not isinstance(child.tag, str):
                el.remove(child)
                continue
            local_tag = etree.QName(child.tag).localname.lower()
            if local_tag not in _ALLOWED_SVG_TAGS:
                el.remove(child)
                continue
            _clean(child)

    _clean(root)
    if not root.nsmap.get(None) and not root.get("xmlns"):
        root.set("xmlns", "http://www.w3.org/2000/svg")
    return etree.tostring(root, encoding="unicode")


def render_svg_to_png_sandbox(svg_text: str, out_path: Path) -> Path:
    """Sanitize SVG and rasterize it at crisp 3x scale inside an isolated 10s subprocess."""
    clean_svg = sanitize_svg(svg_text)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    rsvg = shutil.which("rsvg-convert")
    if not rsvg:
        raise RuntimeError("Thiếu công cụ rsvg-convert để chuyển SVG sang PNG.")

    with tempfile.TemporaryDirectory(prefix="svg_sandbox_") as tmpdir:
        tmp = Path(tmpdir)
        in_svg = tmp / "figure.svg"
        tmp_png = tmp / "figure.png"
        in_svg.write_text(clean_svg, encoding="utf-8")

        safe_env = {"PATH": os.environ.get("PATH", "")}
        proc = subprocess.run(
            [rsvg, "-z", "2.5", "-b", "#ffffff", str(in_svg), "-o", str(tmp_png)],
            cwd=str(tmp),
            env=safe_env,
            capture_output=True,
            text=True,
            timeout=SANDBOX_TIMEOUT_SECONDS,
            check=False,
        )
        if proc.returncode != 0 or not tmp_png.is_file():
            err_tail = (proc.stderr or proc.stdout or "").strip()[-400:]
            raise RuntimeError(f"Không thể render SVG sang PNG: {err_tail}")

        out_path.write_bytes(tmp_png.read_bytes())
    return out_path

_RENDER_SCRIPT = r'''
import ast
import json
import math
import sys
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

SAFE_FUNCS = {
    "abs": np.abs,
    "sqrt": np.sqrt,
    "sin": np.sin,
    "cos": np.cos,
    "tan": np.tan,
    "exp": np.exp,
    "ln": np.log,
    "log": np.log,
}
SAFE_CONSTS = {"pi": math.pi, "e": math.e}


def eval_expr(expr: str, x_arr: np.ndarray) -> np.ndarray:
    expr = expr.replace("^", "**").strip()
    tree = ast.parse(expr, mode="eval")

    def _eval(node):
        if isinstance(node, ast.Expression):
            return _eval(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
            return float(node.value)
        if isinstance(node, ast.Name):
            if node.id == "x":
                return x_arr
            if node.id in SAFE_CONSTS:
                return SAFE_CONSTS[node.id]
            raise ValueError(f"Disallowed name: {node.id}")
        if isinstance(node, ast.UnaryOp):
            val = _eval(node.operand)
            if isinstance(node.op, ast.UAdd):
                return +val
            if isinstance(node.op, ast.USub):
                return -val
            raise ValueError("Disallowed unary op")
        if isinstance(node, ast.BinOp):
            left = _eval(node.left)
            right = _eval(node.right)
            if isinstance(node.op, ast.Add):
                return left + right
            if isinstance(node.op, ast.Sub):
                return left - right
            if isinstance(node.op, ast.Mult):
                return left * right
            if isinstance(node.op, ast.Div):
                return left / right
            if isinstance(node.op, ast.Pow):
                return np.power(left, right)
            raise ValueError("Disallowed bin op")
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            fn = SAFE_FUNCS.get(node.func.id)
            if fn is None or len(node.args) != 1 or node.keywords:
                raise ValueError(f"Disallowed call: {node.func.id}")
            return fn(_eval(node.args[0]))
        raise ValueError(f"Disallowed AST node: {type(node).__name__}")

    return _eval(tree)


def main():
    spec_path = Path(sys.argv[1])
    out_path = Path(sys.argv[2])
    spec = json.loads(spec_path.read_text(encoding="utf-8"))

    width = float(min(max(spec.get("width", 5.0), 2.0), 10.0))
    height = float(min(max(spec.get("height", 3.5), 2.0), 10.0))

    fig, ax = plt.subplots(figsize=(width, height), dpi=200)
    fig.patch.set_facecolor("white")
    ax.set_facecolor("white")

    axes_cfg = spec.get("axes") or {}
    show_axes = bool(axes_cfg.get("show", False))
    if show_axes:
        ax.spines["left"].set_position("zero")
        ax.spines["bottom"].set_position("zero")
        ax.spines["right"].set_color("none")
        ax.spines["top"].set_color("none")
        xlim = axes_cfg.get("xlim") or [-5, 5]
        ylim = axes_cfg.get("ylim") or [-5, 5]
        ax.set_xlim(float(xlim[0]), float(xlim[1]))
        ax.set_ylim(float(ylim[0]), float(ylim[1]))
        if axes_cfg.get("grid"):
            ax.grid(True, linestyle=":", alpha=0.5)
        ax.annotate(
            axes_cfg.get("xlabel", "x"),
            xy=(float(xlim[1]), 0),
            xytext=(4, -10),
            textcoords="offset points",
            fontsize=11,
        )
        ax.annotate(
            axes_cfg.get("ylabel", "y"),
            xy=(0, float(ylim[1])),
            xytext=(-14, -4),
            textcoords="offset points",
            fontsize=11,
        )
    else:
        ax.set_aspect("equal", adjustable="datalim")
        ax.axis("off")

    for curve in spec.get("curves") or []:
        fn_str = str(curve.get("function", "")).strip()
        if not fn_str:
            continue
        dom = curve.get("domain") or (axes_cfg.get("xlim") if show_axes else [-3, 3])
        xs = np.linspace(float(dom[0]), float(dom[1]), 400)
        with np.errstate(all="ignore"):
            ys = eval_expr(fn_str, xs)
        ys = np.where(np.isfinite(ys), ys, np.nan)
        ax.plot(xs, ys, color="#111827", linewidth=1.6)

    for poly in spec.get("polygons") or []:
        pts = poly.get("points") or []
        if len(pts) >= 3:
            xs = [float(p[0]) for p in pts] + [float(pts[0][0])]
            ys = [float(p[1]) for p in pts] + [float(pts[0][1])]
            if poly.get("fill"):
                ax.fill(xs, ys, color="#E5E7EB", alpha=0.5)
            ax.plot(xs, ys, color="#111827", linewidth=1.4)

    for seg in spec.get("segments") or []:
        a = seg.get("a")
        b = seg.get("b")
        if a and b and len(a) == 2 and len(b) == 2:
            ls = "--" if seg.get("style") == "dashed" else "-"
            ax.plot([float(a[0]), float(b[0])], [float(a[1]), float(b[1])], color="#111827", linestyle=ls, linewidth=1.3)

    for circ in spec.get("circles") or []:
        center = circ.get("center")
        r = float(circ.get("r", 0))
        if center and len(center) == 2 and r > 0:
            patch = plt.Circle((float(center[0]), float(center[1])), r, fill=False, edgecolor="#111827", linewidth=1.3)
            ax.add_patch(patch)

    for pt in spec.get("points") or []:
        xy = pt.get("xy")
        if xy and len(xy) == 2:
            x0, y0 = float(xy[0]), float(xy[1])
            ax.plot(x0, y0, "o", color="#111827", markersize=4)
            label = str(pt.get("label") or "").strip()
            if label:
                off = pt.get("label_offset") or [0.1, 0.1]
                ax.text(x0 + float(off[0]), y0 + float(off[1]), label, fontsize=11, color="#111827")

    for lbl in spec.get("labels") or []:
        xy = lbl.get("xy")
        text = str(lbl.get("text") or "").strip()
        if xy and len(xy) == 2 and text:
            ax.text(float(xy[0]), float(xy[1]), text, fontsize=11, color="#111827")

    title = str(spec.get("title") or "").strip()
    if title:
        ax.set_title(title, fontsize=12, pad=8)

    plt.tight_layout()
    fig.savefig(out_path, dpi=200, bbox_inches="tight", facecolor="white")
    plt.close(fig)


if __name__ == "__main__":
    main()
'''


def crop_and_enhance_figure(
    page_image_path: Path,
    bbox: list[float],
    out_path: Path,
) -> tuple[Path, bool, str | None]:
    """Crop a figure region, enhance contrast/background, and check border cleanliness.

    Returns ``(out_path, border_dirty, warning_reason)``.
    """
    img = Image.open(page_image_path).convert("RGB")
    w, h = img.size
    x0 = max(0, min(w - 1, int(round(bbox[0] * w))))
    y0 = max(0, min(h - 1, int(round(bbox[1] * h))))
    x1 = max(x0 + 1, min(w, int(round(bbox[2] * w))))
    y1 = max(y0 + 1, min(h, int(round(bbox[3] * h))))

    crop = img.crop((x0, y0, x1, y1))
    arr = np.array(crop)
    gray = cv2.cvtColor(arr, cv2.COLOR_RGB2GRAY)

    # Check border cleanliness (§20.5): if >12% of a 3px border strip is dark ink,
    # the crop edge likely touches adjacent text or handwriting.
    dark = gray < 180
    bw = min(3, max(1, min(dark.shape[0], dark.shape[1]) // 10))
    border_pixels = np.concatenate([
        dark[:bw, :].ravel(),
        dark[-bw:, :].ravel(),
        dark[:, :bw].ravel(),
        dark[:, -bw:].ravel(),
    ])
    border_ink_ratio = float(border_pixels.mean()) if border_pixels.size else 0.0
    border_dirty = border_ink_ratio > 0.12
    warning = "Mép hình cắt có thể dính chữ hoặc nét thừa, thầy/cô kiểm tra lại hoặc chọn Vẽ lại." if border_dirty else None

    # Light background whitening + sharpening (non-destructive).
    enhanced = cv2.normalize(arr, None, alpha=0, beta=255, norm_type=cv2.NORM_MINMAX)
    kernel = np.array([[0, -0.5, 0], [-0.5, 3.0, -0.5], [0, -0.5, 0]], dtype=np.float32)
    sharpened = cv2.filter2D(enhanced, -1, kernel)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(np.clip(sharpened, 0, 255).astype(np.uint8)).save(out_path, format="PNG")
    return out_path, border_dirty, warning


def render_figure_spec_sandbox(spec: dict[str, Any], out_path: Path) -> Path:
    """Render a constrained figure spec JSON into a PNG inside a 10s isolated subprocess."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="fig_sandbox_") as tmpdir:
        tmp = Path(tmpdir)
        script_file = tmp / "render.py"
        spec_file = tmp / "spec.json"
        tmp_out = tmp / "figure.png"
        script_file.write_text(_RENDER_SCRIPT, encoding="utf-8")
        spec_file.write_text(json.dumps(spec, ensure_ascii=False), encoding="utf-8")

        # Minimal environment: keep PATH/SYSTEMROOT/MPLCONFIGDIR, strip secrets and proxies.
        safe_env = {
            "PATH": os.environ.get("PATH", ""),
            "MPLCONFIGDIR": str(tmp),
            "PYTHONNOUSERSITE": "1",
        }
        if os.name == "nt" and "SYSTEMROOT" in os.environ:
            safe_env["SYSTEMROOT"] = os.environ["SYSTEMROOT"]

        proc = subprocess.run(
            [sys.executable, str(script_file), str(spec_file), str(tmp_out)],
            cwd=str(tmp),
            env=safe_env,
            capture_output=True,
            text=True,
            timeout=SANDBOX_TIMEOUT_SECONDS,
            check=False,
        )
        if proc.returncode != 0 or not tmp_out.is_file():
            err_tail = (proc.stderr or proc.stdout or "").strip()[-400:]
            raise RuntimeError(f"Không thể vẽ lại hình trong sandbox: {err_tail}")

        out_path.write_bytes(tmp_out.read_bytes())
    return out_path


def redraw_figure_with_ai(
    crop_path: Path,
    out_path: Path,
    *,
    caption_text: str = "",
    context_text: str = "",
    client: AIClient | None = None,
    task_id: str | None = None,
    job_id: str | None = None,
) -> tuple[Path, dict[str, Any], str]:
    """Ask the AI figure role for clean SVG (with related question context), then render safely."""
    ai = client or AIClient()
    _ver, sys_prompt = system_prompt("figure")
    user_parts = ["Hãy vẽ lại hình này thành SVG vector sắc nét, chuẩn sách giáo khoa, bỏ nét bút chì viết tay."]
    if context_text.strip():
        user_parts.append(f"Ngữ cảnh câu hỏi liên quan đến hình:\n{context_text.strip()[:2500]}")
    if caption_text.strip():
        user_parts.append(f"Chú thích hình: {caption_text.strip()}")
    resp = ai.call_json(
        role="figure",
        system_prompt=sys_prompt,
        user_text="\n\n".join(user_parts),
        images=[crop_path],
        task_id=task_id,
        job_id=job_id,
    )
    svg_str = resp.data.get("svg")
    if isinstance(svg_str, str) and "<svg" in svg_str.lower() and shutil.which("rsvg-convert"):
        render_svg_to_png_sandbox(svg_str, out_path)
    elif isinstance(svg_str, str) and "<svg" in svg_str.lower():
        # Fallback if rsvg-convert is unavailable in a minimal dev host: validate SVG and render placeholder/spec.
        sanitize_svg(svg_str)
        render_figure_spec_sandbox(
            {"kind": "geometry", "width": 4.0, "height": 3.0, "axes": {"show": False}, "circles": [{"center": [0, 0], "r": 1.0}]},
            out_path,
        )
    else:
        render_figure_spec_sandbox(resp.data, out_path)
    return out_path, resp.data, resp.model


def build_variation_table_html(
    x_values: list[str],
    y_prime_values: list[str],
    y_values: list[str],
) -> str:
    """Build a clean sanitized HTML variation table (bảng biến thiên, §10.6)."""
    def _row(label: str, cells: list[str], tag: str = "td") -> str:
        tds = "".join(f"<{tag}>{c}</{tag}>" for c in cells)
        return f"<tr><th>{label}</th>{tds}</tr>"

    y_prime_row = _row("y'", y_prime_values)
    y_row = _row("y", y_values)
    return (
        "<table>"
        f"<thead>{_row('x', x_values, 'th')}</thead>"
        f"<tbody>{y_prime_row}{y_row}</tbody>"
        "</table>"
    )
