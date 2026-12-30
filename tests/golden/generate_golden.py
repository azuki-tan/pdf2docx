"""Synthetic golden-set generator (spec §14.2, §20.1).

Generates 10 representative non-confidential exam pages across all categories:
1. clean_pdf_text (clean printed exam)
2. straight_scan (straight grayscale scan)
3. tilted_shadow (tilted phone photo with shadow)
4. low_dpi_blurry_watermark (68-74 DPI blurry, tilted, watermarked per §20.1)
5. ink_circled (printed exam with student red/blue circle marks)
6. handwriting (handwritten-style notes)
7. variation_table (exam page with variation table)
8. geometry_graph (exam page with geometry/graph diagram)
9. english_exam (English exam text)
10. dense_formulas (formula-heavy exam page)

Each sample has a PNG image and a reference ``.ir.json`` file.
"""
from __future__ import annotations

import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

CATEGORIES = [
    ("01_clean_printed", "clean_exam", "ĐỀ KIỂM TRA TOÁN - BẢN IN SẠCH\nCâu 1. Cho hàm số y = (2x+1)/(x-1).\nA. x = 1   B. y = 2   C. x = -1   D. y = -2"),
    ("02_straight_scan", "clean_exam", "ĐỀ THI THỬ - BẢN SCAN THẲNG\nCâu 2. Tính đạo hàm của y = x^3 - 3x + 1.\nA. 3x^2 - 3   B. 3x^2 + 3   C. x^2 - 3   D. 3x - 3"),
    ("03_tilted_shadow", "clean_exam", "ẢNH CHỤP ĐIỆN THOẠI NGHIÊNG\nCâu 3. Nghiệm của phương trình 2^x = 8 là:\nA. x = 2   B. x = 3   C. x = 4   D. x = 8"),
    ("04_low_dpi_blurry", "restore_clean", "ĐỀ THCS MẪU ĐỘ PHÂN GIẢI THẤP (72 DPI)\nCâu 4. Rút gọn biểu thức A = sqrt(16) + sqrt(9).\nA. 5   B. 7   C. 12   D. 25"),
    ("05_ink_circled", "restore_clean", "ĐỀ CÓ VẾT KHOANH MỰC HỌC SINH\nCâu 5. Tập xác định của y = ln(x - 1) là:\nA. (1; +oo)   B. [1; +oo)   C. R\\{1}   D. (0; +oo)"),
    ("06_handwriting", "handwriting", "BÀI VIẾT TAY MẪU\nBài 1: Giải phương trình x^2 - 5x + 6 = 0.\nSuy ra x = 2 hoặc x = 3."),
    ("07_variation_table", "clean_exam", "BẢNG BIẾN THIÊN\nCâu 6. Cho bảng biến thiên của hàm số y = f(x).\nx: -oo | 0 | 2 | +oo\ny': +  | 0 | - | 0 | +"),
    ("08_geometry_graph", "clean_exam", "HÌNH HỌC VÀ ĐỒ THỊ\nCâu 7. Cho tam giác ABC vuông tại A, AB = 3, AC = 4.\nTính độ dài cạnh huyền BC."),
    ("09_english_exam", "clean_exam", "ENGLISH TEST - GRADE 12\nQuestion 1. Choose the word whose underlined part differs.\nA. worked   B. played   C. watched   D. stopped"),
    ("10_dense_formulas", "clean_exam", "TRANG NHIỀU CÔNG THỨC\nCâu 8. Tính I = int_0^1 (x^2 + 2x + 1) dx và J = sum_{k=1}^n k^2."),
]


def generate_golden_samples(out_dir: Path) -> list[Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    generated: list[Path] = []
    for name, mode, text in CATEGORIES:
        size = (600, 850) if name == "04_low_dpi_blurry" else (1200, 1700)
        bg = (242, 242, 240) if "scan" in name or "low_dpi" in name else (255, 255, 255)
        img = Image.new("RGB", size, bg)
        draw = ImageDraw.Draw(img)
        y = 80
        for line in text.splitlines():
            draw.text((60, y), line, fill=(20, 20, 20))
            y += 55

        if name == "05_ink_circled":
            # Simulate red student ink circle around choice A.
            draw.ellipse([50, 180, 230, 235], outline=(210, 30, 30), width=5)
        elif name == "04_low_dpi_blurry":
            # Simulate watermark + slight tilt + blur (§20.1).
            draw.text((150, 400), "WATERMARK MAU", fill=(210, 210, 210))
            img = img.rotate(1.8, expand=False, fillcolor=bg).filter(ImageFilter.GaussianBlur(radius=0.8))
        elif name == "03_tilted_shadow":
            img = img.rotate(-2.5, expand=False, fillcolor=(220, 220, 220))
        elif name == "08_geometry_graph":
            draw.polygon([(120, 500), (420, 500), (120, 280)], outline=(20, 20, 20), width=3)

        img_path = out_dir / f"{name}.png"
        img.save(img_path, format="PNG")

        ref_ir = {
            "schema_version": 1,
            "page_index": 0,
            "size_pt": [595.0, 842.0],
            "mode": mode,
            "category": name,
            "reference_text": text,
        }
        (out_dir / f"{name}.ref.json").write_text(
            json.dumps(ref_ir, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        generated.append(img_path)
    return generated


if __name__ == "__main__":
    target = Path(__file__).resolve().parent / "samples"
    files = generate_golden_samples(target)
    print(f"Generated {len(files)} synthetic golden samples in {target}")
