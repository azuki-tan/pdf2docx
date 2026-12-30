"""Tests for the OpenAI-compatible AI client and deterministic mock mode."""
from __future__ import annotations

import io
import json

import httpx
import pytest
from PIL import Image

from app.ai.client import (
    AIClient,
    AIClientError,
    AIConfigError,
    AIInvalidJSONError,
    encode_image_data_url,
    parse_json_tolerant,
)
from app.config import Settings
from app.schemas import PageIR


def _png_bytes(color: tuple[int, int, int] = (255, 255, 255), size: tuple[int, int] = (200, 100)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, format="PNG")
    return buf.getvalue()


def test_parse_json_tolerant_strips_fences_and_prose():
    assert parse_json_tolerant('```json\n{"a": 1}\n```') == {"a": 1}
    assert parse_json_tolerant('Đây là kết quả:\n{"b": "x"}\nHết.') == {"b": "x"}
    with pytest.raises(ValueError):
        parse_json_tolerant("")
    with pytest.raises(ValueError):
        parse_json_tolerant("[1, 2, 3]")


def test_encode_image_caps_longest_edge():
    raw = _png_bytes(size=(3000, 1500))
    data_url, digest = encode_image_data_url(raw, max_edge=1024)
    assert data_url.startswith("data:image/jpeg;base64,")
    assert len(digest) == 64


def test_mock_mode_is_deterministic_and_valid_ir():
    settings = Settings(ai_mock=True)
    calls = []
    client = AIClient(settings, on_call=calls.append)
    img = _png_bytes((240, 240, 240))
    r1 = client.call_json(role="extractor", system_prompt="s", user_text="u", images=[img], mode="clean_exam")
    r2 = client.call_json(role="extractor", system_prompt="s", user_text="u", images=[img], mode="clean_exam")
    assert r1.is_mock is True
    assert r1.data == r2.data
    assert len(calls) == 2
    ir = PageIR.model_validate({"page_index": 0, "mode": "clean_exam", **r1.data})
    assert len(ir.blocks) >= 4
    assert ir.formula_count() >= 5


def test_missing_api_key_raises_config_error():
    settings = Settings(ai_mock=False, ai_base_url="https://example.invalid/v1", ai_api_key="")
    client = AIClient(settings)
    with pytest.raises(AIConfigError):
        client.call_json(role="extractor", system_prompt="s", user_text="u")


def test_retry_on_500_then_succeed():
    attempts = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        attempts["n"] += 1
        if attempts["n"] == 1:
            return httpx.Response(503, json={"error": "busy"})
        return httpx.Response(
            200,
            json={
                "choices": [{"message": {"content": '```json\n{"ok": true}\n```'}}],
                "usage": {"prompt_tokens": 10, "completion_tokens": 5},
            },
        )

    settings = Settings(
        ai_mock=False,
        ai_base_url="https://mock.local/v1",
        ai_api_key="test-key",
        ai_model_extractor="model-a",
        ai_max_retries=2,
    )
    client = AIClient(settings, transport=httpx.MockTransport(handler), sleep_fn=lambda _: None)
    resp = client.call_json(role="extractor", system_prompt="s", user_text="u")
    assert resp.data == {"ok": True}
    assert attempts["n"] == 2


def test_401_does_not_retry_or_fallback():
    attempts = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        attempts["n"] += 1
        return httpx.Response(401, json={"error": "unauthorized"})

    settings = Settings(
        ai_mock=False,
        ai_base_url="https://mock.local/v1",
        ai_api_key="bad-key",
        ai_model_extractor="model-a",
        ai_model_fallback="model-fb",
        ai_max_retries=2,
    )
    client = AIClient(settings, transport=httpx.MockTransport(handler), sleep_fn=lambda _: None)
    with pytest.raises(AIClientError) as exc:
        client.call_json(role="extractor", system_prompt="s", user_text="u")
    assert exc.value.status_code == 401
    assert attempts["n"] == 1


def test_fallback_used_once_when_primary_exhausts_retries():
    seen_models: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        seen_models.append(body["model"])
        if body["model"] == "model-a":
            return httpx.Response(502, json={"error": "upstream"})
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": '{"recovered": true}'}}]},
        )

    settings = Settings(
        ai_mock=False,
        ai_base_url="https://mock.local/v1",
        ai_api_key="k",
        ai_model_extractor="model-a",
        ai_model_fallback="model-fb",
        ai_max_retries=1,
    )
    client = AIClient(settings, transport=httpx.MockTransport(handler), sleep_fn=lambda _: None)
    resp = client.call_json(role="extractor", system_prompt="s", user_text="u")
    assert resp.used_fallback is True
    assert resp.model == "model-fb"
    assert resp.data == {"recovered": True}
    assert seen_models == ["model-a", "model-a", "model-fb"]


def test_invalid_json_repairs_once_then_fails_if_still_broken():
    calls = {"n": 0}

    def handler_repair_ok(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if calls["n"] == 1:
            return httpx.Response(200, json={"choices": [{"message": {"content": "{broken json"}}]})
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"fixed": 1}'}}]})

    settings = Settings(
        ai_mock=False,
        ai_base_url="https://mock.local/v1",
        ai_api_key="k",
        ai_model_extractor="model-a",
        ai_max_retries=0,
    )
    c1 = AIClient(settings, transport=httpx.MockTransport(handler_repair_ok), sleep_fn=lambda _: None)
    assert c1.call_json(role="extractor", system_prompt="s", user_text="u").data == {"fixed": 1}

    def handler_always_broken(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"choices": [{"message": {"content": "not json at all"}}]})

    c2 = AIClient(settings, transport=httpx.MockTransport(handler_always_broken), sleep_fn=lambda _: None)
    with pytest.raises(AIInvalidJSONError):
        c2.call_json(role="extractor", system_prompt="s", user_text="u")
