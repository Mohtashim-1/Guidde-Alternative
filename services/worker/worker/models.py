"""Plain data passed into the (pure) render functions. Built from DB rows by db.py."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass
class StepData:
    id: str
    position: int
    action: str
    title: str = ""
    narration: str = ""
    timestamp_ms: int = 0
    highlight: dict[str, Any] | None = None
    annotations: dict[str, Any] = field(default_factory=lambda: {"box": True, "arrow": False, "ripple": True, "zoom": True})
    duration_ms: int | None = None
    clip_start_ms: int | None = None
    clip_end_ms: int | None = None
    screenshot_key: str | None = None


@dataclass
class GuideData:
    id: str
    title: str = "Untitled guide"
    summary: str = ""
    intro_narration: str = ""
    outro_narration: str = ""
    voice: str = "af_heart"
    intro_slide: bool = True
    outro_slide: bool = True
    audio_source: str = "ai"  # ai | mic | none
    use_recording: bool = True
    show_camera: bool = True
    brand_color: str = "#1f6feb"
    recording_key: str | None = None
    camera_key: str | None = None
    recording_has_audio: bool = False
    steps: list[StepData] = field(default_factory=list)


@dataclass
class Assets:
    """Local file paths for everything the renderer reads."""

    screenshots: dict[str, str] = field(default_factory=dict)  # step_id -> path
    recording: str | None = None
    camera: str | None = None


@dataclass
class Chapter:
    step_id: str
    start_ms: int
    title: str


@dataclass
class RenderResult:
    video_path: str
    thumbnail_path: str | None
    duration_ms: int
    chapters: list[Chapter]
