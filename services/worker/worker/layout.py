"""Pure geometry and timing helpers (no Pillow, no IO) — easy to unit test."""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from typing import Any

# ---------------------------------------------------------------- constants
WIDTH, HEIGHT = 1920, 1080
FPS = 25
SAMPLE_RATE = 24_000
SAMPLES_PER_FRAME = SAMPLE_RATE // FPS  # 960, exact

CAPTION_H = 150  # bottom caption band
MARGIN_X = 70
MARGIN_TOP = 50
GAP_ABOVE_CAPTION = 20

MIN_STEP_S = 2.5
NARRATION_PAD_S = 0.7
MIN_SLIDE_S = 3.0
ZOOM_IN_S = 0.8
RIPPLE_S = 0.7
MAX_ZOOM = 1.6


@dataclass(frozen=True)
class Rect:
    x: float
    y: float
    w: float
    h: float

    @property
    def cx(self) -> float:
        return self.x + self.w / 2

    @property
    def cy(self) -> float:
        return self.y + self.h / 2

    @property
    def x2(self) -> float:
        return self.x + self.w

    @property
    def y2(self) -> float:
        return self.y + self.h


def content_area(width: int = WIDTH, height: int = HEIGHT) -> Rect:
    """Area above the caption band where screenshots / recordings are placed."""
    return Rect(MARGIN_X, MARGIN_TOP, width - 2 * MARGIN_X, height - MARGIN_TOP - CAPTION_H - GAP_ABOVE_CAPTION)


def fit_rect(src_w: float, src_h: float, area: Rect, even: bool = False) -> Rect:
    """Largest rect with the source aspect ratio that fits inside `area`, centred."""
    if src_w <= 0 or src_h <= 0:
        return area
    scale = min(area.w / src_w, area.h / src_h)
    w, h = src_w * scale, src_h * scale
    if even:  # video encoders want even dimensions
        w, h = max(2, int(w) // 2 * 2), max(2, int(h) // 2 * 2)
    return Rect(area.x + (area.w - w) / 2, area.y + (area.h - h) / 2, w, h)


def map_highlight(highlight: dict[str, Any] | None, img_w: float, img_h: float) -> Rect | None:
    """Element rect in CSS px (viewport coordinates) -> image pixel coordinates.

    Screenshots are viewport * devicePixelRatio, so scaling by image/viewport handles DPR.
    Returns None when the highlight is missing, empty or entirely off-screen.
    """
    if not highlight:
        return None
    try:
        vw = float(highlight.get("viewport_width") or 0)
        vh = float(highlight.get("viewport_height") or 0)
        x, y = float(highlight["x"]), float(highlight["y"])
        w, h = float(highlight["width"]), float(highlight["height"])
    except (KeyError, TypeError, ValueError):
        return None
    if vw <= 0 or vh <= 0 or w <= 0 or h <= 0:
        return None
    sx, sy = img_w / vw, img_h / vh
    r = Rect(x * sx, y * sy, w * sx, h * sy)
    # Clip to the image; drop if nothing is visible.
    x1, y1 = max(0.0, r.x), max(0.0, r.y)
    x2, y2 = min(img_w, r.x2), min(img_h, r.y2)
    if x2 - x1 < 2 or y2 - y1 < 2:
        return None
    return Rect(x1, y1, x2 - x1, y2 - y1)


def zoom_factor_for(elem: Rect, img_w: float, img_h: float, max_zoom: float = MAX_ZOOM) -> float:
    """Zoom less when the element is already big; never zoom out."""
    if elem.w <= 0 or elem.h <= 0:
        return 1.0
    # Keep the element (plus context) within ~55% of the visible width/height.
    fit = min(0.55 * img_w / elem.w, 0.55 * img_h / elem.h)
    return max(1.0, min(max_zoom, fit))


def zoom_window(img_w: float, img_h: float, center_x: float, center_y: float, zoom: float) -> Rect:
    """Crop window (image px) for a given zoom centred on a point, clamped to the image."""
    zoom = max(1.0, zoom)
    w, h = img_w / zoom, img_h / zoom
    x = min(max(center_x - w / 2, 0.0), img_w - w)
    y = min(max(center_y - h / 2, 0.0), img_h - h)
    return Rect(x, y, w, h)


def ease_in_out(t: float) -> float:
    t = min(max(t, 0.0), 1.0)
    return 0.5 - 0.5 * math.cos(math.pi * t)


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def map_point(px: float, py: float, crop: Rect, dest: Rect) -> tuple[float, float]:
    """Image point -> frame point, given the crop window shown inside `dest`."""
    return dest.x + (px - crop.x) / crop.w * dest.w, dest.y + (py - crop.y) / crop.h * dest.h


def map_rect(r: Rect, crop: Rect, dest: Rect) -> Rect:
    x1, y1 = map_point(r.x, r.y, crop, dest)
    x2, y2 = map_point(r.x2, r.y2, crop, dest)
    return Rect(x1, y1, x2 - x1, y2 - y1)


# ---------------------------------------------------------------- timing
def frames_for(seconds: float) -> int:
    return max(1, int(round(seconds * FPS)))


def step_seconds(duration_ms: int | None, narration_s: float) -> float:
    """Explicit duration wins; otherwise narration + padding, at least MIN_STEP_S."""
    if duration_ms and duration_ms > 0:
        return duration_ms / 1000
    return max(narration_s + NARRATION_PAD_S, MIN_STEP_S)


def slide_seconds(narration_s: float) -> float:
    return max(narration_s + 0.8, MIN_SLIDE_S)


def clip_window_ms(
    timestamps: list[int],
    i: int,
    clip_start: int | None,
    clip_end: int | None,
    recording_ms: int,
) -> tuple[int, int]:
    """Recording segment [start, end) for step i. Explicit trims win; otherwise from just before
    this step's action to just before the next one (last step: +3 s), capped to the recording."""
    lead = 300
    start = clip_start if clip_start is not None else max(0, timestamps[i] - lead)
    if clip_end is not None:
        end = clip_end
    elif i + 1 < len(timestamps):
        end = timestamps[i + 1] - lead
    else:
        end = timestamps[i] + 3000
    start = max(0, min(start, recording_ms))
    end = max(0, min(end, recording_ms))
    if end - start < 500:  # always show at least half a second
        end = min(recording_ms, start + 500)
        start = max(0, min(start, end - 500))
    return start, end


# ---------------------------------------------------------------- text
_MD = re.compile(r"\*\*(.+?)\*\*|__(.+?)__|`([^`]+)`")


def strip_markdown(text: str) -> str:
    text = _MD.sub(lambda m: next(g for g in m.groups() if g is not None), text or "")
    text = re.sub(r"[*_#>`]", "", text)
    return " ".join(text.split())


def parse_color(value: str | None, default: tuple[int, int, int] = (31, 111, 235)) -> tuple[int, int, int]:
    if not value:
        return default
    v = value.strip().lstrip("#")
    if len(v) == 3:
        v = "".join(c * 2 for c in v)
    if len(v) != 6 or not re.fullmatch(r"[0-9a-fA-F]{6}", v):
        return default
    return int(v[0:2], 16), int(v[2:4], 16), int(v[4:6], 16)
