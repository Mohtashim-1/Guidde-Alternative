"""Find a usable TrueType font (Docker: DejaVu; this dev machine: Noto)."""

from __future__ import annotations

import glob
import os
from functools import lru_cache

from PIL import ImageFont

_REGULAR = [
    os.environ.get("WORKER_FONT_REGULAR", ""),
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
    "/usr/share/fonts/noto/NotoSans-Regular.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
]
_BOLD = [
    os.environ.get("WORKER_FONT_BOLD", ""),
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf",
    "/usr/share/fonts/noto/NotoSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
]


@lru_cache(maxsize=4)
def _font_path(bold: bool) -> str | None:
    for p in _BOLD if bold else _REGULAR:
        if p and os.path.isfile(p):
            return p
    pattern = "*Sans*Bold*.ttf" if bold else "*Sans*Regular*.ttf"
    hits = sorted(glob.glob(f"/usr/share/fonts/**/{pattern}", recursive=True))
    return hits[0] if hits else None


@lru_cache(maxsize=64)
def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    path = _font_path(bold)
    if path:
        return ImageFont.truetype(path, size)
    return ImageFont.load_default(size)
