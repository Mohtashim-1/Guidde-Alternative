from __future__ import annotations

from fastapi.testclient import TestClient

from app.generator import generate_guide
from app.llm import LLMError, extract_json
from app.main import app, get_llm
from app.sanitize import step_to_llm_payload
from app.schemas import (
    GeneratedStep,
    GenerateRequest,
    LLMGuideMeta,
    LLMStepsOutput,
    RecordedStep,
)

SAMPLE_STEPS = [
    {"index": 0, "action": "navigate", "url": "https://app.example.com/settings/profile?token=abc123", "page_title": "Profile | Example"},
    {"index": 1, "action": "click", "element": {"tag": "button", "text": "Edit profile"}, "page_title": "Profile | Example"},
    {"index": 2, "action": "input", "element": {"tag": "input", "label": "Email", "input_type": "email"}, "value": "me@corp.com"},
    {"index": 3, "action": "input", "element": {"tag": "input", "label": "Password", "input_type": "password"}, "value": "hunter2"},
    {"index": 4, "action": "click", "element": {"tag": "button", "selector": "div > svg"}},
    {"index": 5, "action": "click", "element": {"tag": "button", "text": "Save changes"}},
]


class FakeLLM:
    """Echoes a step for every index it receives; can be told to fail or drop steps."""

    model = "fake-model"

    def __init__(self, fail_steps: bool = False, fail_meta: bool = False, drop: set[int] | None = None):
        self.fail_steps, self.fail_meta, self.drop = fail_steps, fail_meta, drop or set()
        self.calls: list[list[dict]] = []

    async def complete_json(self, messages, schema, name):
        self.calls.append(messages)
        if schema is LLMStepsOutput:
            if self.fail_steps:
                raise LLMError("boom")
            import json, re

            payload = json.loads(messages[-1]["content"].split("Recorded actions:\n", 1)[1])
            return LLMStepsOutput(
                steps=[
                    GeneratedStep(index=p["index"], title=f"LLM step {p['index']}", description="d", narration="n")
                    for p in payload
                    if p["index"] not in self.drop
                ]
            )
        if self.fail_meta:
            raise LLMError("boom")
        return LLMGuideMeta(title="How to edit your profile", summary="s", intro_narration="i", outro_narration="o")


def req(**kw) -> GenerateRequest:
    return GenerateRequest(steps=[RecordedStep(**s) for s in SAMPLE_STEPS], **kw)


async def test_happy_path_uses_llm_for_all_steps():
    out = await generate_guide(FakeLLM(), req())
    assert out.title == "How to edit your profile"
    assert [s.title for s in out.steps] == [f"LLM step {i}" for i in range(6)]
    assert out.used_fallback_for == []
    # icon-only button gets flagged for the vision model
    assert [s.index for s in out.steps if s.needs_vision] == [4]


async def test_missing_steps_get_template_fallback():
    out = await generate_guide(FakeLLM(drop={1, 5}), req())
    assert out.used_fallback_for == [1, 5]
    assert out.steps[1].title == "Click **Edit profile**"
    assert out.steps[5].title == "Click **Save changes**"


async def test_llm_down_still_returns_full_guide():
    out = await generate_guide(FakeLLM(fail_steps=True, fail_meta=True), req())
    assert len(out.steps) == 6 and out.used_fallback_for == list(range(6))
    assert out.steps[0].title == "Go to the **Profile** page"
    assert out.steps[3].title == "Enter your password"
    assert out.title.startswith("How to")


async def test_chunking_passes_previous_titles():
    llm = FakeLLM()
    await generate_guide(llm, req(), steps_per_chunk=2)
    step_calls = [c for c in llm.calls if "Recorded actions" in c[-1]["content"]]
    assert len(step_calls) == 3
    assert "Previous steps" in step_calls[1][-1]["content"]


def test_payload_never_leaks_secrets_or_typed_values():
    steps = [RecordedStep(**s) for s in SAMPLE_STEPS]
    blob = str([step_to_llm_payload(s) for s in steps])
    assert "hunter2" not in blob and "me@corp.com" not in blob
    assert "token=abc123" not in blob  # query strings stripped
    assert step_to_llm_payload(steps[3])["value"] == "[hidden]"
    assert step_to_llm_payload(steps[2])["value"] == "[user input]"


def test_extract_json_handles_fences_and_noise():
    assert extract_json('```json\n{"a": 1}\n```') == '{"a": 1}'
    assert extract_json('Sure! {"a": {"b": 2}} done') == '{"a": {"b": 2}}'


def test_api_endpoint_and_duplicate_indices():
    app.dependency_overrides[get_llm] = lambda: FakeLLM()
    try:
        client = TestClient(app)
        r = client.post("/v1/guides/generate", json={"steps": SAMPLE_STEPS})
        assert r.status_code == 200, r.text
        assert len(r.json()["steps"]) == 6
        dup = [SAMPLE_STEPS[1], SAMPLE_STEPS[1]]
        assert client.post("/v1/guides/generate", json={"steps": dup}).status_code == 422
    finally:
        app.dependency_overrides.clear()


async def test_basic_auth_header_replaces_bearer():
    import base64

    import httpx
    from openai import AsyncOpenAI

    from app.config import Settings
    from app.llm import OpenAICompatibleChat

    seen = {}

    def handler(request: httpx.Request):
        seen["auth"] = request.headers.get("authorization")
        return httpx.Response(200, json={"id": "x", "object": "chat.completion", "created": 0, "model": "m",
            "choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant",
            "content": '{"title":"t","summary":"s","intro_narration":"i","outro_narration":"o"}'}}]})

    s = Settings(llm_base_url="http://fake/v1", llm_api_key="bearer-key", llm_basic_auth="alice:s3cret")
    chat = OpenAICompatibleChat(s)
    # keep the headers the wrapper configured, swap only the transport
    chat.client = chat.client.with_options(http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    await chat.complete_json([{"role": "user", "content": "x"}], LLMGuideMeta, "guide_meta")
    assert seen["auth"] == "Basic " + base64.b64encode(b"alice:s3cret").decode()


async def test_proxy_token_in_query_and_bearer_in_header():
    import httpx

    from app.config import Settings
    from app.llm import OpenAICompatibleChat

    seen = {}

    def handler(request: httpx.Request):
        seen["auth"] = request.headers.get("authorization")
        seen["token"] = request.url.params.get("token")
        return httpx.Response(200, json={"id": "x", "object": "chat.completion", "created": 0, "model": "m",
            "choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant",
            "content": '{"title":"t","summary":"s","intro_narration":"i","outro_narration":"o"}'}}]})

    s = Settings(llm_base_url="http://fake/v1", llm_api_key="vllm-key", llm_proxy_token="proxy-tok")
    chat = OpenAICompatibleChat(s)
    chat.client = chat.client.with_options(http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    await chat.complete_json([{"role": "user", "content": "x"}], LLMGuideMeta, "guide_meta")
    assert seen == {"auth": "Bearer vllm-key", "token": "proxy-tok"}
