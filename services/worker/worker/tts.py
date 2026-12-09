from __future__ import annotations

import logging
import time

import httpx
import numpy as np

from .media import read_wav

log = logging.getLogger(__name__)


class TTSClient:
    """Calls services/tts. Retries twice; raises on final failure (render turns that into silence)."""

    def __init__(self, base_url: str, api_key: str = "", retries: int = 2, timeout_s: float = 120):
        self.url = base_url.rstrip("/") + "/v1/tts"
        self.headers = {"authorization": f"Bearer {api_key}"} if api_key else {}
        self.retries = retries
        self.client = httpx.Client(timeout=timeout_s)

    def __call__(self, text: str, voice: str) -> np.ndarray:
        last: Exception | None = None
        for attempt in range(self.retries + 1):
            try:
                r = self.client.post(self.url, json={"text": text, "voice": voice or "af_heart", "speed": 1.0}, headers=self.headers)
                if r.status_code == 422 and voice != "af_heart":
                    # Unknown voice id: fall back to the default voice rather than going silent.
                    log.warning("TTS rejected voice %r, using af_heart", voice)
                    voice = "af_heart"
                    continue
                r.raise_for_status()
                return read_wav(r.content)
            except (httpx.HTTPError, ValueError, OSError) as e:
                last = e
                if attempt < self.retries:
                    time.sleep(1.0 * (attempt + 1))
        raise RuntimeError(f"TTS failed after {self.retries + 1} attempts: {last}")

    def close(self) -> None:
        self.client.close()
