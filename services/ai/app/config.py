from __future__ import annotations

from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """All settings come from environment variables (or .env)."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # Any OpenAI-compatible endpoint: self-hosted vLLM, Groq, Together, OpenRouter, ...
    llm_base_url: str = "http://localhost:8000/v1"
    llm_api_key: str = "not-needed-for-local-vllm"
    llm_model: str = "openai/gpt-oss-120b"
    # For an LLM behind a reverse proxy with HTTP Basic auth (e.g. Caddy basicauth):
    # "username:password". Sent instead of the Bearer key.
    llm_basic_auth: str = ""
    # For an LLM behind a proxy that takes its token in the URL (Vast.ai's Caddy: ?token=...),
    # so the Authorization header stays free for the vLLM --api-key.
    llm_proxy_token: str = ""
    llm_proxy_token_param: str = "token"

    # How to ask for JSON. vLLM and most providers support "json_schema" for gpt-oss.
    # Use "json_object" or "none" if your provider rejects json_schema.
    llm_json_mode: Literal["json_schema", "json_object", "none"] = "json_schema"

    # gpt-oss supports low/medium/high. "low" is plenty for step descriptions.
    # Set to empty string to not send the parameter at all.
    llm_reasoning_effort: str = "low"

    llm_temperature: float = 0.3
    llm_timeout_s: float = 120.0
    llm_max_retries: int = 2

    # Long recordings are split so each LLM call stays small and reliable.
    steps_per_chunk: int = 20

    # Optional shared secret; when set, requests must send `Authorization: Bearer <key>`.
    service_api_key: str = ""


settings = Settings()
