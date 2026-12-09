from __future__ import annotations

import subprocess

import numpy as np
import pytest
from PIL import Image, ImageDraw

from worker.layout import SAMPLE_RATE


def sine_tts(seconds_per_word: float = 0.3):
    """Fake TTS: a quiet tone whose length depends on the text, like real speech."""
    calls: list[str] = []

    def tts(text: str, voice: str) -> np.ndarray:
        calls.append(text)
        n = int(max(1, len(text.split())) * seconds_per_word * SAMPLE_RATE)
        t = np.arange(n) / SAMPLE_RATE
        return (np.sin(2 * np.pi * 440 * t) * 3000).astype(np.int16)

    tts.calls = calls  # type: ignore[attr-defined]
    return tts


def make_screenshot(path, w=1280, h=800, button=(900, 600, 160, 48), label="Save changes"):
    img = Image.new("RGB", (w, h), (246, 248, 250))
    d = ImageDraw.Draw(img)
    d.rectangle((0, 0, w, 64), fill=(31, 41, 55))
    d.text((24, 22), "Acme CRM - Settings", fill=(255, 255, 255))
    for i in range(6):
        d.rectangle((80, 120 + i * 70, 700, 160 + i * 70), outline=(200, 205, 210), width=2)
    x, y, bw, bh = button
    d.rounded_rectangle((x, y, x + bw, y + bh), radius=8, fill=(31, 111, 235))
    d.text((x + 20, y + 16), label, fill=(255, 255, 255))
    img.save(path, quality=90)
    return path


def make_webm(path, seconds: float, size="1280x800", source="testsrc", audio=True):
    args = ["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", f"{source}=size={size}:rate=30:duration={seconds}"]
    if audio:
        args += ["-f", "lavfi", "-i", f"sine=frequency=330:duration={seconds}", "-c:a", "libopus"]
    args += ["-c:v", "libvpx", "-b:v", "1M", "-deadline", "realtime", "-cpu-used", "8", str(path)]
    subprocess.run(args, check=True)
    return path


def ffprobe_json(path):
    import json

    out = subprocess.run(
        ["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
        capture_output=True, check=True,
    ).stdout
    return json.loads(out)


@pytest.fixture
def tts():
    return sine_tts()
