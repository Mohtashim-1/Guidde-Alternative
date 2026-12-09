from __future__ import annotations

import hmac
import logging

from fastapi import Depends, FastAPI, Header, HTTPException

from .config import settings
from .generator import generate_guide
from .llm import JSONChat, OpenAICompatibleChat
from .schemas import GenerateRequest, GenerateResponse

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

app = FastAPI(title="Guide AI service", version="0.1.0")
_llm: JSONChat | None = None


def get_llm() -> JSONChat:
    global _llm
    if _llm is None:
        _llm = OpenAICompatibleChat(settings)
    return _llm


def require_key(authorization: str | None = Header(default=None)) -> None:
    if not settings.service_api_key:
        return
    expected = f"Bearer {settings.service_api_key}"
    if not authorization or not hmac.compare_digest(authorization, expected):
        raise HTTPException(status_code=401, detail="invalid or missing API key")


@app.get("/health")
async def health() -> dict:
    return {"ok": True, "model": settings.llm_model}


@app.post("/v1/guides/generate", response_model=GenerateResponse, dependencies=[Depends(require_key)])
async def generate(req: GenerateRequest, llm: JSONChat = Depends(get_llm)) -> GenerateResponse:
    """Recorded steps in -> step titles, descriptions, narration + guide title/summary out.

    Also use it to regenerate a single step: send just that step.
    """
    indices = [s.index for s in req.steps]
    if len(indices) != len(set(indices)):
        raise HTTPException(status_code=422, detail="step indices must be unique")
    return await generate_guide(llm, req, settings.steps_per_chunk)
