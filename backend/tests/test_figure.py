"""Tests for figure crop/cleanliness check, sandbox redraw (3 shapes), and variation table."""
from __future__ import annotations

from pathlib import Path

import pytest
from PIL import Image, ImageDraw

from app.ai.client import AIClient
from app.ai.figure import (
    build_variation_table_html,
    crop_and_enhance_figure,
    redraw_figure_with_ai,
    render_figure_spec_sandbox,
    sanitize_svg,
)
from app.config import Settings
from app.schemas import sanitize_table_html


def test_sandbox_redraw_three_representative_figures(tmp_path: Path):
    specs = [
        (
            "parabola.png",
            {
                "kind": "function_graph",
                "title": "Đồ thị y = x² - 2x",
                "width": 5.0,
                "height": 3.5,
                "axes": {"show": True, "xlabel": "x", "ylabel": "y", "xlim": [-2, 4], "ylim": [-2, 5], "grid": True},
                "curves": [{"function": "x^2 - 2*x", "domain": [-1.5, 3.5]}],
                "points": [{"xy": [1, -1], "label": "I(1;-1)", "label_offset": [0.15, -0.3]}],
            },
        ),
        (
            "geometry_triangle.png",
            {
                "kind": "geometry",
                "width": 4.5,
                "height": 4.0,
                "axes": {"show": False},
                "polygons": [{"points": [[0, 0], [4, 0], [1.5, 3]], "fill": False}],
                "segments": [{"a": [1.5, 3], "b": [1.5, 0], "style": "dashed"}],
                "circles": [{"center": [2.0, 1.08], "r": 2.27}],
                "points": [
                    {"xy": [0, 0], "label": "B", "label_offset": [-0.3, -0.2]},
                    {"xy": [4, 0], "label": "C", "label_offset": [0.15, -0.2]},
                    {"xy": [1.5, 3], "label": "A", "label_offset": [0.05, 0.15]},
                    {"xy": [1.5, 0], "label": "H", "label_offset": [0.05, -0.3]},
                ],
            },
        ),
        (
            "sine_wave.png",
            {
                "kind": "function_graph",
                "title": "Đồ thị y = sin(x)",
                "width": 5.5,
                "height": 3.0,
                "axes": {"show": True, "xlabel": "x", "ylabel": "y", "xlim": [-4, 4], "ylim": [-1.5, 1.5], "grid": True},
                "curves": [{"function": "sin(x)", "domain": [-3.5, 3.5]}],
            },
        ),
    ]
    for filename, spec in specs:
        out = tmp_path / filename
        render_figure_spec_sandbox(spec, out)
        assert out.is_file()
        assert out.stat().st_size > 2000
        with Image.open(out) as im:
            assert im.width > 200 and im.height > 200


def test_sandbox_blocks_malicious_expression(tmp_path: Path):
    bad_spec = {
        "kind": "function_graph",
        "axes": {"show": True, "xlim": [-1, 1], "ylim": [-1, 1]},
        "curves": [{"function": "__import__('os').system('echo pwn')", "domain": [-1, 1]}],
    }
    with pytest.raises(RuntimeError):
        render_figure_spec_sandbox(bad_spec, tmp_path / "bad.png")


def test_crop_detects_dirty_border_and_clean_border(tmp_path: Path):
    clean_img = Image.new("RGB", (200, 200), (255, 255, 255))
    draw = ImageDraw.Draw(clean_img)
    draw.rectangle([50, 50, 150, 150], outline=(0, 0, 0), width=3)
    clean_path = tmp_path / "clean.png"
    clean_img.save(clean_path)
    _, dirty1, warn1 = crop_and_enhance_figure(clean_path, [0.1, 0.1, 0.9, 0.9], tmp_path / "c1.png")
    assert dirty1 is False
    assert warn1 is None

    dirty_img = Image.new("RGB", (200, 200), (0, 0, 0))
    dirty_path = tmp_path / "dirty.png"
    dirty_img.save(dirty_path)
    _, dirty2, warn2 = crop_and_enhance_figure(dirty_path, [0.0, 0.0, 1.0, 1.0], tmp_path / "c2.png")
    assert dirty2 is True
    assert warn2 is not None


def test_redraw_figure_with_mock_ai(tmp_path: Path):
    crop = tmp_path / "crop.png"
    Image.new("RGB", (100, 100), (255, 255, 255)).save(crop)
    out = tmp_path / "redraw.png"
    client = AIClient(Settings(ai_mock=True))
    res_path, spec, model = redraw_figure_with_ai(crop, out, caption_text="Hình 1", client=client)
    assert res_path.is_file()
    assert model == "mock-figure"
    assert spec["kind"] == "function_graph"


def test_variation_table_template_sanitizes_cleanly():
    html = build_variation_table_html(["-∞", "0", "2", "+∞"], ["+", "0", "-", "0", "+"], ["-∞", "4", "0", "+∞"])
    sanitized = sanitize_table_html(html)
    assert "<table>" in sanitized
    assert "<th>x</th>" in sanitized


def test_sanitize_svg_strips_scripts_and_external_urls():
    dirty = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" onload="alert(1)">'
        '<script>alert("xss")</script>'
        '<circle cx="100" cy="100" r="80" fill="#eee" onclick="evil()"/>'
        '<image href="https://evil.example/a.png" width="10" height="10"/>'
        '<line x1="100" y1="100" x2="100" y2="20" stroke="#000" marker-end="url(#arrow)"/>'
        "</svg>"
    )
    clean = sanitize_svg(dirty)
    assert "<script" not in clean
    assert "onload" not in clean
    assert "onclick" not in clean
    assert "evil.example" not in clean
    assert "<circle" in clean
    assert "url(#arrow)" in clean
    assert clean.count("xmlns=") == 1
