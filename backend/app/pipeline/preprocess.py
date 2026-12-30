"""PDF page rendering and image preprocessing (spec §10.1 steps 1-2)."""
from __future__ import annotations

import logging
from pathlib import Path

import cv2
import fitz  # PyMuPDF
import numpy as np
from PIL import Image, ImageOps

from ..config import Settings
from ..services.storage import allocate_path, safe_resolve

logger = logging.getLogger(__name__)


def count_pdf_pages(pdf_path: Path) -> int:
    with fitz.open(pdf_path) as doc:
        return len(doc)


def _deskew_and_enhance(rgb: np.ndarray) -> np.ndarray:
    """Gentle deskew (0.5°..10°) and light contrast normalization."""
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    # Estimate skew using text/ink mask.
    _, thresh = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    coords = np.column_stack(np.where(thresh > 0))
    out = rgb
    if coords.shape[0] > 500:
        rect = cv2.minAreaRect(coords[:, ::-1].astype(np.float32))
        angle = rect[-1]
        if angle < -45:
            angle = -(90 + angle)
        else:
            angle = -angle
        if 0.5 <= abs(angle) <= 10.0:
            h, w = rgb.shape[:2]
            mat = cv2.getRotationMatrix2D((w / 2.0, h / 2.0), angle, 1.0)
            out = cv2.warpAffine(
                rgb,
                mat,
                (w, h),
                flags=cv2.INTER_CUBIC,
                borderMode=cv2.BORDER_REPLICATE,
            )

    # Mild contrast normalization on luminance channel (preserves ink colors).
    lab = cv2.cvtColor(out, cv2.COLOR_RGB2LAB)
    l_ch, a_ch, b_ch = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=1.5, tileGridSize=(8, 8))
    l_eq = clahe.apply(l_ch)
    # Blend 35% CLAHE + 65% original to avoid amplifying paper grain.
    l_blend = cv2.addWeighted(l_ch, 0.65, l_eq, 0.35, 0)
    merged = cv2.merge([l_blend, a_ch, b_ch])
    return cv2.cvtColor(merged, cv2.COLOR_LAB2RGB)


def preprocess_page_image(
    raw_img: Image.Image,
    job_id: str,
    page_index: int,
    *,
    settings: Settings | None = None,
) -> tuple[str, str, int, int]:
    """Save original and preprocessed PNGs; return ``(deskewed_rel, orig_rel, width, height)``."""
    oriented = ImageOps.exif_transpose(raw_img).convert("RGB")
    orig_abs, orig_rel = allocate_path(
        "pages", job_id, ".png", prefix=f"p{page_index:04d}_orig_", settings=settings
    )
    oriented.save(orig_abs, format="PNG")

    arr = np.array(oriented)
    try:
        processed = _deskew_and_enhance(arr)
    except Exception:
        logger.warning("Deskew failed for job=%s page=%d; keeping original", job_id, page_index)
        processed = arr

    proc_img = Image.fromarray(processed)
    proc_abs, proc_rel = allocate_path(
        "pages", job_id, ".png", prefix=f"p{page_index:04d}_", settings=settings
    )
    proc_img.save(proc_abs, format="PNG")
    return proc_rel, orig_rel, proc_img.width, proc_img.height


def split_file_to_pages(
    stored_rel_path: str,
    mime: str,
    job_id: str,
    start_index: int,
    *,
    dpi: int = 250,
    settings: Settings | None = None,
) -> list[dict]:
    """Render a PDF or single image upload into preprocessed page records."""
    abs_path = safe_resolve(stored_rel_path, settings)
    results: list[dict] = []

    if mime == "application/pdf":
        scale = dpi / 72.0
        matrix = fitz.Matrix(scale, scale)
        with fitz.open(abs_path) as doc:
            for i, page in enumerate(doc):
                pix = page.get_pixmap(matrix=matrix, alpha=False)
                img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
                text_hint = (page.get_text("text") or "").strip()[:8000]
                proc_rel, orig_rel, w, h = preprocess_page_image(
                    img, job_id, start_index + i, settings=settings
                )
                results.append(
                    {
                        "page_index": start_index + i,
                        "image_path": proc_rel,
                        "orig_image_path": orig_rel,
                        "width": w,
                        "height": h,
                        "text_layer": text_hint or None,
                    }
                )
    else:
        with Image.open(abs_path) as img:
            proc_rel, orig_rel, w, h = preprocess_page_image(
                img, job_id, start_index, settings=settings
            )
        results.append(
            {
                "page_index": start_index,
                "image_path": proc_rel,
                "orig_image_path": orig_rel,
                "width": w,
                "height": h,
                "text_layer": None,
            }
        )
    return results
