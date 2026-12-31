"""OpenAI-compatible AI client with deterministic mock mode (spec §10.3).

Features:
- Sends requests to ``POST {AI_BASE_URL}/chat/completions`` with Bearer token.
- Encodes images as JPEG base64 data URLs (longest edge capped at 2048px unless
  ``max_edge`` is overridden for detailed crops).
- Requests JSON output; strips markdown code fences; performs one repair call
  when the model returns invalid JSON.
- Retries network errors, timeouts, HTTP 429, and 5xx with exponential backoff
  up to ``AI_MAX_RETRIES``; never retries 4xx configuration/auth errors.
- Falls back once to ``AI_MODEL_FALLBACK`` if the primary role model fails.
- Records every call via an optional ``on_call`` hook (used to insert into
  ``ai_calls`` without holding open DB transactions during network I/O).
- ``AI_MOCK=true`` returns deterministic, valid JSON keyed on image hash.
"""
from __future__ import annotations

import base64
import hashlib
import io
import json
import logging
import random
import re
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

import httpx
from PIL import Image

from ..config import Settings, get_settings
from .prompts import PROMPT_VERSIONS

logger = logging.getLogger(__name__)

_FENCE_RE = re.compile(r"^\s*```(?:json)?\s*\n?(.*?)\n?\s*```\s*$", re.DOTALL | re.IGNORECASE)


class AIClientError(RuntimeError):
    """Base error for AI client failures with a user-friendly Vietnamese message."""

    def __init__(self, message: str, *, retryable: bool = False, status_code: int | None = None):
        super().__init__(message)
        self.retryable = retryable
        self.status_code = status_code


class AIConfigError(AIClientError):
    """Raised when AI_API_KEY, AI_BASE_URL, or model name is missing."""


class AIInvalidJSONError(AIClientError):
    """Raised when model output is still invalid JSON after one repair attempt."""


@dataclass
class AICallTelemetry:
    role: str
    model: str
    prompt_version: str
    input_tokens: int = 0
    output_tokens: int = 0
    cost_vnd: float = 0.0
    latency_ms: int = 0
    status: str = "ok"
    error: str | None = None
    task_id: str | None = None
    job_id: str | None = None


@dataclass
class AIResponse:
    data: dict[str, Any]
    model: str
    prompt_version: str
    used_fallback: bool = False
    is_mock: bool = False
    telemetry: list[AICallTelemetry] = field(default_factory=list)


def encode_image_data_url(
    image: bytes | Path | Image.Image,
    *,
    max_edge: int = 2048,
    quality: int = 85,
) -> tuple[str, str]:
    """Return ``(data_url, sha256_hex)`` for an image resized to ``max_edge``."""
    if isinstance(image, Path):
        raw_bytes = image.read_bytes()
        img = Image.open(io.BytesIO(raw_bytes))
    elif isinstance(image, bytes):
        raw_bytes = image
        img = Image.open(io.BytesIO(raw_bytes))
    else:
        img = image
        buf0 = io.BytesIO()
        img.save(buf0, format="PNG")
        raw_bytes = buf0.getvalue()

    digest = hashlib.sha256(raw_bytes).hexdigest()
    img = img.convert("RGB")
    w, h = img.size
    longest = max(w, h)
    if longest > max_edge and max_edge > 0:
        scale = max_edge / float(longest)
        img = img.resize((max(1, int(w * scale)), max(1, int(h * scale))), Image.Resampling.LANCZOS)

    out = io.BytesIO()
    img.save(out, format="JPEG", quality=quality, optimize=True)
    b64 = base64.b64encode(out.getvalue()).decode("ascii")
    return f"data:image/jpeg;base64,{b64}", digest


def parse_json_tolerant(raw_text: str) -> dict[str, Any]:
    """Parse JSON from model output, tolerating ```json fences and stray wrappers."""
    text = (raw_text or "").strip()
    if not text:
        raise ValueError("Empty model output")
    m = _FENCE_RE.match(text)
    if m:
        text = m.group(1).strip()
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        start = text.find("{")
        end = text.rfind("}")
        if start != -1 and end > start:
            parsed = json.loads(text[start : end + 1])
        else:
            raise
    if not isinstance(parsed, dict):
        raise ValueError("Model output JSON root must be an object")
    return parsed


def estimate_cost_vnd(input_tokens: int, output_tokens: int, settings: Settings) -> float:
    in_cost = (input_tokens / 1_000_000.0) * settings.ai_price_input_vnd_per_mtok
    out_cost = (output_tokens / 1_000_000.0) * settings.ai_price_output_vnd_per_mtok
    return round(in_cost + out_cost, 4)


def _mock_payload(role: str, seed_hex: str, mode: str = "clean_exam") -> dict[str, Any]:
    """Deterministic mock responses keyed on image hash + role + mode."""
    h = int(seed_hex[:8], 16) if seed_hex else 0
    q_num = (h % 5) + 1
    a_val = (h % 4) + 1
    b_val = ((h >> 3) % 5) + 1

    if role == "planner":
        suggested = mode if mode in {"clean_exam", "restore_clean", "handwriting"} else "clean_exam"
        ink_regions = [[0.08, 0.42, 0.92, 0.56]] if suggested == "restore_clean" else []
        return {
            "page_type": "exam",
            "mode_suggestion": suggested,
            "needs_specialist": [],
            "ink_regions": ink_regions,
            "estimated_calls": 2,
        }

    if role == "extractor":
        needs_rev = mode in {"restore_clean", "handwriting"}
        reason = (
            "Bị vết mực che"
            if mode == "restore_clean"
            else ("Chữ viết tay chưa rõ nét" if mode == "handwriting" else None)
        )
        blocks: list[dict[str, Any]] = [
            {
                "id": "b1",
                "type": "header",
                "bbox": [0.06, 0.04, 0.94, 0.11],
                "confidence": 0.97,
                "needs_review": False,
                "review_reason": None,
                "runs": [{"t": "text", "s": "ĐỀ KIỂM TRA TOÁN (DỮ LIỆU GIẢ LẬP)"}],
            },
            {
                "id": "b2",
                "type": "question",
                "bbox": [0.06, 0.14, 0.94, 0.28],
                "confidence": 0.94,
                "needs_review": False,
                "review_reason": None,
                "runs": [
                    {"t": "text", "s": f"Câu {q_num}. Cho hàm số "},
                    {"t": "math", "latex": f"y = \\frac{{{a_val}x + {b_val}}}{{x - 1}}", "display": False},
                    {"t": "text", "s": ". Tìm tiệm cận đứng của đồ thị hàm số đã cho."},
                ],
            },
            {
                "id": "b3",
                "type": "choices",
                "bbox": [0.08, 0.29, 0.92, 0.39],
                "confidence": 0.95,
                "needs_review": False,
                "review_reason": None,
                "choice_layout": "2x2",
                "choices": [
                    {"label": "A.", "runs": [{"t": "math", "latex": "x = 1", "display": False}]},
                    {"label": "B.", "runs": [{"t": "math", "latex": f"y = {a_val}", "display": False}]},
                    {"label": "C.", "runs": [{"t": "math", "latex": "x = -1", "display": False}]},
                    {"label": "D.", "runs": [{"t": "math", "latex": f"y = -{b_val}", "display": False}]},
                ],
            },
            {
                "id": "b4",
                "type": "question",
                "bbox": [0.06, 0.42, 0.94, 0.56],
                "confidence": 0.78 if needs_rev else 0.92,
                "needs_review": needs_rev,
                "review_reason": reason,
                "runs": [
                    {"t": "text", "s": f"Câu {q_num + 1}. Tính tích phân "},
                    {
                        "t": "math",
                        "latex": f"I = \\int_0^{{{a_val}}} (2x + {b_val})\\,dx",
                        "display": True,
                    },
                ],
            },
            {
                "id": "b5",
                "type": "table",
                "bbox": [0.08, 0.60, 0.92, 0.74],
                "confidence": 0.91,
                "needs_review": False,
                "review_reason": None,
                "table_html": (
                    "<table><thead><tr><th>x</th><th>-∞</th><th>1</th><th>+∞</th></tr></thead>"
                    "<tbody><tr><td>y'</td><td>-</td><td>||</td><td>-</td></tr></tbody></table>"
                ),
            },
            {
                "id": "b6",
                "type": "figure",
                "bbox": [0.22, 0.76, 0.78, 0.93],
                "confidence": 0.90,
                "needs_review": False,
                "review_reason": None,
                "figure": {
                    "asset_id": "",
                    "redraw_asset_id": None,
                    "redraw_status": "none",
                    "caption_runs": [{"t": "text", "s": "Hình 1. Đồ thị minh hoạ"}],
                },
            },
        ]
        return {"size_pt": [595.0, 842.0], "blocks": blocks}

    if role in {"specialist", "reread"}:
        return {
            "blocks": [
                {
                    "id": "b_sp1",
                    "type": "question",
                    "bbox": [0.0, 0.0, 1.0, 1.0],
                    "confidence": 0.93,
                    "needs_review": False,
                    "review_reason": None,
                    "runs": [
                        {"t": "text", "s": f"Câu {q_num + 1}. Tính tích phân "},
                        {
                            "t": "math",
                            "latex": f"I = \\int_0^{{{a_val}}} (2x + {b_val})\\,dx",
                            "display": True,
                        },
                    ],
                }
            ]
        }

    if role == "verifier":
        return {"issues": []}

    if role == "adjudicator":
        return {"choice": "A", "reason": "Bản A rõ ràng và khớp ảnh gốc."}

    if role == "figure":
        return {
            "kind": "function_graph",
            "title": "Đồ thị hàm số",
            "width": 5.0,
            "height": 3.5,
            "axes": {"show": True, "xlabel": "x", "ylabel": "y", "xlim": [-2, 4], "ylim": [-2, 5], "grid": True},
            "points": [{"xy": [1.0, -1.0], "label": "I(1;-1)", "label_offset": [0.15, -0.3]}],
            "segments": [],
            "circles": [],
            "polygons": [],
            "curves": [{"function": "x^2 - 2*x", "domain": [-1.5, 3.5]}],
            "labels": [],
        }

    return {}


class AIClient:
    """OpenAI-compatible multimodal JSON client."""

    def __init__(
        self,
        settings: Settings | None = None,
        *,
        transport: httpx.BaseTransport | None = None,
        on_call: Callable[[AICallTelemetry], None] | None = None,
        sleep_fn: Callable[[float], None] = time.sleep,
    ) -> None:
        self.settings = settings or get_settings()
        self._transport = transport
        self._on_call = on_call
        self._sleep = sleep_fn

    def _emit(self, rec: AICallTelemetry) -> None:
        if self._on_call is not None:
            try:
                self._on_call(rec)
            except Exception:
                logger.exception("Failed to record AI call telemetry for role=%s", rec.role)

    def _build_messages(
        self,
        system_prompt: str,
        user_text: str,
        images: list[tuple[str, str]],
    ) -> list[dict[str, Any]]:
        content: list[dict[str, Any]] = [{"type": "text", "text": user_text}]
        for data_url, _digest in images:
            content.append({"type": "image_url", "image_url": {"url": data_url}})
        return [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": content},
        ]

    def _post_chat(
        self,
        *,
        model: str,
        messages: list[dict[str, Any]],
        use_response_format: bool,
    ) -> tuple[str, int, int]:
        url = f"{self.settings.ai_base_url}/chat/completions"
        headers = {
            "Authorization": f"Bearer {self.settings.ai_api_key}",
            "Content-Type": "application/json",
        }
        payload: dict[str, Any] = {
            "model": model,
            "messages": messages,
            "temperature": 0.0,
        }
        if use_response_format:
            payload["response_format"] = {"type": "json_object"}

        with httpx.Client(
            timeout=float(self.settings.ai_timeout_seconds),
            transport=self._transport,
        ) as client:
            resp = client.post(url, headers=headers, json=payload)

        if resp.status_code == 400 and use_response_format:
            # Gateway might not support response_format=json_object; retry once without it.
            payload.pop("response_format", None)
            with httpx.Client(
                timeout=float(self.settings.ai_timeout_seconds),
                transport=self._transport,
            ) as client:
                resp = client.post(url, headers=headers, json=payload)

        if resp.status_code == 429 or resp.status_code >= 500:
            raise AIClientError(
                f"Máy chủ AI tạm thời bận hoặc lỗi (HTTP {resp.status_code}).",
                retryable=True,
                status_code=resp.status_code,
            )
        if resp.status_code >= 400:
            raise AIClientError(
                f"Lỗi cấu hình hoặc xác thực AI (HTTP {resp.status_code}).",
                retryable=False,
                status_code=resp.status_code,
            )

        body = resp.json()
        choices = body.get("choices") or []
        if not choices:
            raise AIClientError("Phản hồi AI không có nội dung.", retryable=True)
        content = choices[0].get("message", {}).get("content", "")
        if isinstance(content, list):
            content = "".join(
                part.get("text", "") for part in content if isinstance(part, dict)
            )
        usage = body.get("usage") or {}
        in_tok = int(usage.get("prompt_tokens") or 0)
        out_tok = int(usage.get("completion_tokens") or 0)
        return str(content), in_tok, out_tok

    def _call_model_with_retries(
        self,
        *,
        role: str,
        model: str,
        prompt_version: str,
        messages: list[dict[str, Any]],
        task_id: str | None,
        job_id: str | None,
    ) -> tuple[dict[str, Any], list[AICallTelemetry]]:
        telemetry_list: list[AICallTelemetry] = []
        max_attempts = max(1, 1 + self.settings.ai_max_retries)
        last_exc: Exception | None = None

        for attempt in range(1, max_attempts + 1):
            t0 = time.monotonic()
            try:
                raw_text, in_tok, out_tok = self._post_chat(
                    model=model,
                    messages=messages,
                    use_response_format=True,
                )
                latency = int((time.monotonic() - t0) * 1000)
                rec = AICallTelemetry(
                    role=role,
                    model=model,
                    prompt_version=prompt_version,
                    input_tokens=in_tok,
                    output_tokens=out_tok,
                    cost_vnd=estimate_cost_vnd(in_tok, out_tok, self.settings),
                    latency_ms=latency,
                    status="ok",
                    task_id=task_id,
                    job_id=job_id,
                )
                telemetry_list.append(rec)
                self._emit(rec)
                try:
                    return parse_json_tolerant(raw_text), telemetry_list
                except (ValueError, json.JSONDecodeError):
                    # One JSON repair attempt.
                    repair_messages = [
                        {
                            "role": "system",
                            "content": "Bạn là công cụ sửa lỗi cú pháp JSON. Chỉ trả về một đối tượng JSON hợp lệ, không giải thích.",
                        },
                        {
                            "role": "user",
                            "content": f"Sửa đoạn JSON lỗi cú pháp sau thành JSON hợp lệ:\n{raw_text[:12000]}",
                        },
                    ]
                    rt0 = time.monotonic()
                    repaired, r_in, r_out = self._post_chat(
                        model=model,
                        messages=repair_messages,
                        use_response_format=True,
                    )
                    r_lat = int((time.monotonic() - rt0) * 1000)
                    r_rec = AICallTelemetry(
                        role=f"{role}_repair",
                        model=model,
                        prompt_version=prompt_version,
                        input_tokens=r_in,
                        output_tokens=r_out,
                        cost_vnd=estimate_cost_vnd(r_in, r_out, self.settings),
                        latency_ms=r_lat,
                        status="ok",
                        task_id=task_id,
                        job_id=job_id,
                    )
                    telemetry_list.append(r_rec)
                    self._emit(r_rec)
                    try:
                        return parse_json_tolerant(repaired), telemetry_list
                    except (ValueError, json.JSONDecodeError) as exc:
                        raise AIInvalidJSONError(
                            "AI trả về dữ liệu không đúng định dạng JSON sau khi thử sửa.",
                            retryable=False,
                        ) from exc

            except (httpx.TimeoutException, httpx.TransportError) as exc:
                latency = int((time.monotonic() - t0) * 1000)
                rec = AICallTelemetry(
                    role=role,
                    model=model,
                    prompt_version=prompt_version,
                    latency_ms=latency,
                    status="error",
                    error=type(exc).__name__,
                    task_id=task_id,
                    job_id=job_id,
                )
                telemetry_list.append(rec)
                self._emit(rec)
                last_exc = AIClientError(
                    "Không kết nối được tới máy chủ AI hoặc quá thời gian chờ.",
                    retryable=True,
                )
            except AIClientError as exc:
                latency = int((time.monotonic() - t0) * 1000)
                if not isinstance(exc, AIInvalidJSONError):
                    rec = AICallTelemetry(
                        role=role,
                        model=model,
                        prompt_version=prompt_version,
                        latency_ms=latency,
                        status="error",
                        error=str(exc),
                        task_id=task_id,
                        job_id=job_id,
                    )
                    telemetry_list.append(rec)
                    self._emit(rec)
                last_exc = exc
                if not exc.retryable:
                    raise

            if attempt < max_attempts:
                base_delay = min(2.0 ** (attempt - 1), 8.0)
                self._sleep(base_delay + random.uniform(0.15, 0.85))

        assert last_exc is not None
        raise last_exc

    def call_json(
        self,
        *,
        role: str,
        system_prompt: str,
        user_text: str,
        images: list[bytes | Path | Image.Image] | None = None,
        mode: str = "clean_exam",
        max_edge: int = 2048,
        task_id: str | None = None,
        job_id: str | None = None,
    ) -> AIResponse:
        """Invoke an AI role and return validated JSON dict + telemetry."""
        prompt_version = PROMPT_VERSIONS.get(role, "v1")
        encoded_images: list[tuple[str, str]] = []
        for img in images or []:
            encoded_images.append(encode_image_data_url(img, max_edge=max_edge))

        if self.settings.ai_mock:
            seed = encoded_images[0][1] if encoded_images else hashlib.sha256(user_text.encode("utf-8")).hexdigest()
            model_name = f"mock-{role}"
            rec = AICallTelemetry(
                role=role,
                model=model_name,
                prompt_version=prompt_version,
                input_tokens=100,
                output_tokens=120,
                cost_vnd=0.0,
                latency_ms=5,
                status="mock",
                task_id=task_id,
                job_id=job_id,
            )
            self._emit(rec)
            return AIResponse(
                data=_mock_payload(role, seed, mode=mode),
                model=model_name,
                prompt_version=prompt_version,
                used_fallback=False,
                is_mock=True,
                telemetry=[rec],
            )

        if not (self.settings.ai_api_key or "").strip():
            raise AIConfigError("Chưa cấu hình khóa AI (AI_API_KEY) trong tệp .env.", retryable=False)
        if not (self.settings.ai_base_url or "").strip():
            raise AIConfigError("Chưa cấu hình địa chỉ AI (AI_BASE_URL) trong tệp .env.", retryable=False)

        primary_model = self.settings.role_model(role)
        if not primary_model:
            raise AIConfigError(
                f"Chưa cấu hình model AI cho vai {role} và không có AI_MODEL_FALLBACK.",
                retryable=False,
            )

        messages = self._build_messages(system_prompt, user_text, encoded_images)
        all_telemetry: list[AICallTelemetry] = []
        try:
            data, tel = self._call_model_with_retries(
                role=role,
                model=primary_model,
                prompt_version=prompt_version,
                messages=messages,
                task_id=task_id,
                job_id=job_id,
            )
            all_telemetry.extend(tel)
            return AIResponse(
                data=data,
                model=primary_model,
                prompt_version=prompt_version,
                used_fallback=False,
                is_mock=False,
                telemetry=all_telemetry,
            )
        except AIClientError as primary_err:
            fallback = (self.settings.ai_model_fallback or "").strip()
            if fallback and fallback != primary_model and primary_err.status_code not in {401, 403}:
                logger.warning(
                    "Primary model failed for role=%s; attempting fallback once (job_id=%s task_id=%s)",
                    role,
                    job_id,
                    task_id,
                )
                data, tel = self._call_model_with_retries(
                    role=role,
                    model=fallback,
                    prompt_version=prompt_version,
                    messages=messages,
                    task_id=task_id,
                    job_id=job_id,
                )
                all_telemetry.extend(tel)
                return AIResponse(
                    data=data,
                    model=fallback,
                    prompt_version=prompt_version,
                    used_fallback=True,
                    is_mock=False,
                    telemetry=all_telemetry,
                )
            raise
