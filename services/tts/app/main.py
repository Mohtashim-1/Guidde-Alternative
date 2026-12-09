"""Kokoro-82M text-to-speech service (Apache-2.0 model, runs on CPU).

POST /v1/tts      {"text": "...", "voice": "af_heart", "speed": 1.0}  -> audio/wav (24 kHz mono)
GET  /v1/voices   -> available voices
"""

from __future__ import annotations

import asyncio
import hmac
import io
import logging
import os
import re
import time

import numpy as np
import soundfile as sf
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from pydantic import BaseModel, Field, field_validator

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("tts")

SAMPLE_RATE = 24_000
REPO_ID = os.getenv("KOKORO_REPO_ID", "hexgrad/Kokoro-82M")
SERVICE_API_KEY = os.getenv("SERVICE_API_KEY", "")
MAX_CHARS = int(os.getenv("TTS_MAX_CHARS", "4000"))

# First letter of a Kokoro voice id = language code.
LANGS = {
    "a": "English (US)",
    "b": "English (UK)",
    "e": "Spanish",
    "f": "French",
    "h": "Hindi",
    "i": "Italian",
    "p": "Portuguese (BR)",
}
VOICES = {
    "af_heart": "US female, warm (best quality)",
    "af_bella": "US female, bright",
    "af_nicole": "US female, soft",
    "am_michael": "US male",
    "am_fenrir": "US male, deep",
    "bf_emma": "UK female",
    "bm_george": "UK male",
    "ef_dora": "Spanish female",
    "em_alex": "Spanish male",
    "ff_siwis": "French female",
    "hf_alpha": "Hindi female",
    "hm_omega": "Hindi male",
    "if_sara": "Italian female",
    "im_nicola": "Italian male",
    "pf_dora": "Portuguese female",
    "pm_alex": "Portuguese male",
}
DEFAULT_VOICE = os.getenv("TTS_DEFAULT_VOICE", "af_heart")

app = FastAPI(title="Kokoro TTS service", version="0.1.0")

_pipelines: dict[str, object] = {}
# Torch CPU inference: one synthesis at a time per process; scale with more replicas.
_lock = asyncio.Lock()


def _pipeline(lang: str):
    if lang not in _pipelines:
        from kokoro import KPipeline  # heavy import, do it lazily

        log.info("loading Kokoro pipeline for lang=%s", lang)
        _pipelines[lang] = KPipeline(lang_code=lang, repo_id=REPO_ID)
    return _pipelines[lang]


class TTSRequest(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_CHARS)
    voice: str = DEFAULT_VOICE
    speed: float = Field(default=1.0, ge=0.5, le=2.0)

    @field_validator("voice")
    @classmethod
    def known_voice(cls, v: str) -> str:
        if v not in VOICES:
            raise ValueError(f"unknown voice '{v}', see GET /v1/voices")
        return v

    @field_validator("text")
    @classmethod
    def not_blank(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("text is empty")
        return v


def require_key(authorization: str | None = Header(default=None)) -> None:
    if not SERVICE_API_KEY:
        return
    if not authorization or not hmac.compare_digest(authorization, f"Bearer {SERVICE_API_KEY}"):
        raise HTTPException(status_code=401, detail="invalid or missing API key")


def _clean_for_speech(text: str) -> str:
    """Narration should already be plain, but strip markdown just in case."""
    text = re.sub(r"\*\*(.+?)\*\*", r"\1", text)
    text = re.sub(r"[`*_#>]", "", text)
    return " ".join(text.split())


def _synthesize(text: str, voice: str, speed: float) -> np.ndarray:
    pipeline = _pipeline(voice[0])
    chunks = []
    for _graphemes, _phonemes, audio in pipeline(text, voice=voice, speed=speed, split_pattern=r"\n+"):
        if audio is not None:
            chunks.append(audio.detach().cpu().numpy() if hasattr(audio, "detach") else np.asarray(audio))
    if not chunks:
        raise RuntimeError("model produced no audio")
    return np.concatenate(chunks).astype(np.float32)


@app.on_event("startup")
async def warm_up() -> None:
    if os.getenv("TTS_WARMUP", "1") == "1":
        try:
            await run_in_threadpool(_synthesize, "Ready.", DEFAULT_VOICE, 1.0)
            log.info("warm-up done")
        except Exception:
            log.exception("warm-up failed (service still starts)")


@app.get("/health")
async def health() -> dict:
    return {"ok": True, "loaded_langs": sorted(_pipelines)}


@app.get("/v1/voices")
async def voices() -> dict:
    return {
        "default": DEFAULT_VOICE,
        "voices": [{"id": k, "description": d, "language": LANGS[k[0]]} for k, d in VOICES.items()],
    }


@app.post("/v1/tts", dependencies=[Depends(require_key)])
async def tts(req: TTSRequest) -> Response:
    text = _clean_for_speech(req.text)
    started = time.perf_counter()
    async with _lock:
        try:
            audio = await run_in_threadpool(_synthesize, text, req.voice, req.speed)
        except Exception as e:
            log.exception("synthesis failed")
            raise HTTPException(status_code=500, detail="synthesis failed") from e

    buf = io.BytesIO()
    sf.write(buf, audio, SAMPLE_RATE, format="WAV", subtype="PCM_16")
    duration_ms = round(len(audio) / SAMPLE_RATE * 1000)
    log.info("tts voice=%s chars=%d audio=%dms took=%.2fs", req.voice, len(text), duration_ms, time.perf_counter() - started)
    return Response(
        content=buf.getvalue(),
        media_type="audio/wav",
        # The render worker uses this to time each step's segment to its narration.
        headers={"X-Audio-Duration-Ms": str(duration_ms), "X-Sample-Rate": str(SAMPLE_RATE)},
    )
