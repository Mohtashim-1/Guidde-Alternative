"""Thin wrapper over any OpenAI-compatible chat endpoint that returns validated JSON."""

from __future__ import annotations

import base64
import json
import logging
import re
from typing import Protocol, TypeVar

from openai import AsyncOpenAI
from pydantic import BaseModel, ValidationError

from .config import Settings

log = logging.getLogger(__name__)
T = TypeVar("T", bound=BaseModel)

_FENCE = re.compile(r"^```(?:json)?\s*|\s*```$", re.MULTILINE)


class LLMError(RuntimeError):
    pass


class JSONChat(Protocol):
    model: str

    async def complete_json(self, messages: list[dict], schema: type[T], name: str) -> T: ...


def extract_json(text: str) -> str:
    """Best effort: strip code fences / reasoning noise and return the outermost JSON object."""
    text = _FENCE.sub("", text.strip())
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end <= start:
        raise LLMError("no JSON object in model output")
    return text[start : end + 1]


class OpenAICompatibleChat:
    def __init__(self, settings: Settings):
        self.s = settings
        self.model = settings.llm_model
        headers = None
        if settings.llm_basic_auth:
            token = base64.b64encode(settings.llm_basic_auth.encode()).decode()
            headers = {"Authorization": f"Basic {token}"}  # overrides the Bearer header
        self.client = AsyncOpenAI(
            base_url=settings.llm_base_url,
            api_key=settings.llm_api_key or "unused",
            timeout=settings.llm_timeout_s,
            max_retries=1,
            default_headers=headers,
            default_query={settings.llm_proxy_token_param: settings.llm_proxy_token} if settings.llm_proxy_token else None,
        )

    def _response_format(self, schema: type[BaseModel], name: str) -> dict | None:
        mode = self.s.llm_json_mode
        if mode == "json_schema":
            return {
                "type": "json_schema",
                "json_schema": {"name": name, "schema": schema.model_json_schema(), "strict": False},
            }
        if mode == "json_object":
            return {"type": "json_object"}
        return None

    async def complete_json(self, messages: list[dict], schema: type[T], name: str) -> T:
        kwargs: dict = {
            "model": self.model,
            "messages": messages,
            "temperature": self.s.llm_temperature,
        }
        if fmt := self._response_format(schema, name):
            kwargs["response_format"] = fmt
        if self.s.llm_reasoning_effort:
            kwargs["extra_body"] = {"reasoning_effort": self.s.llm_reasoning_effort}

        last_err: Exception | None = None
        for attempt in range(1, self.s.llm_max_retries + 2):
            try:
                resp = await self.client.chat.completions.create(**kwargs)
                content = resp.choices[0].message.content or ""
                return schema.model_validate_json(extract_json(content))
            except (ValidationError, LLMError, json.JSONDecodeError) as e:
                last_err = e
                log.warning("LLM returned invalid JSON for %s (attempt %d): %s", name, attempt, e)
            except Exception as e:  # network / provider errors
                last_err = e
                log.warning("LLM call failed for %s (attempt %d): %s", name, attempt, e)
        raise LLMError(f"{name}: giving up after retries: {last_err}")
