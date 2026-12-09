"""Pure rendering: GuideData + local asset files + a TTS callable -> MP4 / GIF files.

No database or S3 access here, so it can be tested on its own.
"""

from __future__ import annotations

import logging
import os
from collections.abc import Callable, Iterator
from dataclasses import dataclass

import numpy as np
from PIL import Image

from . import media
from .frames import BUBBLE, RecordingStep, ScreenshotStep, draw_box, draw_ripple, render_slide, render_text_card, to_bytes
from .layout import (
    FPS,
    HEIGHT,
    RIPPLE_S,
    SAMPLE_RATE,
    SAMPLES_PER_FRAME,
    WIDTH,
    Rect,
    clip_window_ms,
    content_area,
    fit_rect,
    frames_for,
    map_highlight,
    map_rect,
    parse_color,
    slide_seconds,
    step_seconds,
    strip_markdown,
)
from .models import Assets, Chapter, GuideData, RenderResult, StepData

log = logging.getLogger(__name__)

TTSFn = Callable[[str, str], np.ndarray]  # (text, voice) -> int16 mono @ 24 kHz
LEAD_S = 0.2  # silence before each narration
ANNOTATED_ACTIONS = {"click", "input", "select", "keypress", "submit", "hover"}


class Speech:
    """TTS with caching; a failing TTS yields silence instead of failing the render."""

    def __init__(self, tts: TTSFn | None, voice: str):
        self.tts, self.voice = tts, voice
        self.cache: dict[str, np.ndarray] = {}
        self.failures = 0

    def __call__(self, text: str) -> np.ndarray:
        text = strip_markdown(text or "")
        if not text or self.tts is None:
            return np.zeros(0, dtype=np.int16)
        if text not in self.cache:
            try:
                self.cache[text] = np.asarray(self.tts(text, self.voice), dtype=np.int16)
            except Exception as e:  # noqa: BLE001 - any TTS problem -> silent step
                self.failures += 1
                log.warning("TTS failed, using silence for %r: %s", text[:60], e)
                self.cache[text] = np.zeros(0, dtype=np.int16)
        return self.cache[text]


@dataclass
class RecordingInfo:
    video: str
    duration_ms: int
    width: int
    height: int
    dest: Rect
    audio: np.ndarray | None
    camera: str | None
    camera_ms: int


@dataclass
class Segment:
    kind: str  # slide | shot | card | rec
    frames: int
    audio: np.ndarray
    step: StepData | None = None
    still: bytes | None = None
    shot: ScreenshotStep | None = None
    rec: RecordingStep | None = None
    clip: tuple[int, int] | None = None


def _seconds(samples: np.ndarray) -> float:
    return len(samples) / SAMPLE_RATE


def _prepare_recording(guide: GuideData, assets: Assets, workdir: str) -> RecordingInfo | None:
    if not (guide.use_recording and assets.recording and os.path.isfile(assets.recording)):
        return None
    try:
        video = os.path.join(workdir, "recording.mp4")
        media.transcode_for_seeking(assets.recording, video)
        w, h = media.video_size(video)
        dur = media.duration_ms(video)
        audio = None
        if guide.audio_source == "mic" and media.has_audio(assets.recording):
            audio = media.extract_audio(assets.recording, os.path.join(workdir, "recording.wav"))
        camera, camera_ms = None, 0
        if guide.show_camera and assets.camera and os.path.isfile(assets.camera):
            try:
                camera = os.path.join(workdir, "camera.mp4")
                media.transcode_for_seeking(assets.camera, camera)
                camera_ms = media.duration_ms(camera)
            except media.MediaError as e:
                log.warning("camera video unusable, rendering without bubble: %s", e)
                camera = None
        return RecordingInfo(video, dur, w, h, fit_rect(w, h, content_area(), even=True), audio, camera, camera_ms)
    except media.MediaError as e:
        log.warning("recording unusable, falling back to screenshots: %s", e)
        return None


def _element_in_recording(step: StepData, rec: RecordingInfo) -> Rect | None:
    """Only trust the element position when the recording matches the page viewport
    (tab recordings); a full-screen recording has unknown offsets."""
    hl = step.highlight
    if not hl or step.action not in ANNOTATED_ACTIONS:
        return None
    vw, vh = float(hl.get("viewport_width") or 0), float(hl.get("viewport_height") or 0)
    if vw <= 0 or vh <= 0 or abs(vw / vh - rec.width / rec.height) > 0.04 * (rec.width / rec.height):
        return None
    el = map_highlight(hl, rec.width, rec.height)
    return map_rect(el, Rect(0, 0, rec.width, rec.height), rec.dest) if el else None


def _load_image(path: str | None) -> Image.Image | None:
    if not path or not os.path.isfile(path):
        return None
    try:
        img = Image.open(path)
        img.load()
        return img.convert("RGB")
    except OSError as e:
        log.warning("bad screenshot %s: %s", path, e)
        return None


def plan_segments(guide: GuideData, assets: Assets, tts: TTSFn | None, workdir: str) -> tuple[list[Segment], Speech]:
    brand = parse_color(guide.brand_color)
    rec = _prepare_recording(guide, assets, workdir)
    use_mic = guide.audio_source == "mic" and guide.recording_has_audio and rec is not None and rec.audio is not None
    narrate = guide.audio_source == "ai" or (guide.audio_source == "mic" and not use_mic)
    speech = Speech(tts if narrate else None, guide.voice)
    lead = int(LEAD_S * SAMPLE_RATE)
    segments: list[Segment] = []

    def audio_for(samples: np.ndarray, frames: int, lead_samples: int) -> np.ndarray:
        return media.fit_samples(samples, frames * SAMPLES_PER_FRAME, lead_samples)

    if guide.intro_slide:
        a = speech(guide.intro_narration)
        n = frames_for(slide_seconds(_seconds(a) + LEAD_S if len(a) else 0))
        still = to_bytes(render_slide(guide.title, guide.summary, brand, "intro"))
        segments.append(Segment("slide", n, audio_for(a, n, lead), still=still))

    steps = sorted(guide.steps, key=lambda s: s.position)
    timestamps = [s.timestamp_ms for s in steps]
    for i, step in enumerate(steps):
        no = i + 1
        if rec is not None:
            start, end = clip_window_ms(timestamps, i, step.clip_start_ms, step.clip_end_ms, rec.duration_ms)
            clip_s = (end - start) / 1000
            if use_mic:
                assert rec.audio is not None
                clip_audio = rec.audio[start * SAMPLE_RATE // 1000 : end * SAMPLE_RATE // 1000]
                seconds = step.duration_ms / 1000 if step.duration_ms else clip_s
                n = frames_for(seconds)
                audio = audio_for(clip_audio, n, 0)
            else:
                a = speech(step.narration)
                seconds = step.duration_ms / 1000 if step.duration_ms else max(clip_s, step_seconds(None, _seconds(a) + LEAD_S if len(a) else 0))
                n = frames_for(seconds)
                audio = audio_for(a, n, lead)
            click_t = (step.timestamp_ms - start) / 1000 if start <= step.timestamp_ms <= end else None
            r = RecordingStep(no, step.title, brand, rec.dest, _element_in_recording(step, rec), click_t, step.annotations)
            segments.append(Segment("rec", n, audio, step=step, rec=r, clip=(start, end)))
            continue

        a = speech(step.narration)
        n = frames_for(step_seconds(step.duration_ms, _seconds(a) + LEAD_S if len(a) else 0))
        audio = audio_for(a, n, lead)
        img = _load_image(assets.screenshots.get(step.id))
        if img is None:
            segments.append(Segment("card", n, audio, step=step, still=to_bytes(render_text_card(no, step.title, brand))))
            continue
        element = map_highlight(step.highlight, *img.size) if step.action in ANNOTATED_ACTIONS else None
        shot = ScreenshotStep(img, no, step.title, brand, element, step.annotations)
        segments.append(Segment("shot", n, audio, step=step, shot=shot))

    if guide.outro_slide:
        a = speech(guide.outro_narration)
        n = frames_for(slide_seconds(_seconds(a) + LEAD_S if len(a) else 0))
        still = to_bytes(render_slide("That's it!", guide.title, brand, "outro"))
        segments.append(Segment("slide", n, audio_for(a, n, lead), still=still))

    if not segments:
        raise ValueError("nothing to render")
    return segments, speech


def _rec_frames(seg: Segment, rec_video: str, camera: str | None) -> Iterator[tuple[Image.Image, Image.Image | None]]:
    assert seg.rec is not None and seg.clip is not None
    start, end = seg.clip
    dw, dh = int(seg.rec.dest.w), int(seg.rec.dest.h)
    video_it = media.decode_frames(rec_video, start, end - start, dw, dh)
    cam_it = media.decode_frames(camera, start, end - start, BUBBLE, BUBBLE, square_crop=True) if camera else None
    last_v: Image.Image | None = None
    last_c: Image.Image | None = None
    try:
        for _ in range(seg.frames):
            buf = next(video_it, None)
            if buf is not None:
                last_v = Image.frombytes("RGB", (dw, dh), buf)
            if cam_it is not None:
                cbuf = next(cam_it, None)
                if cbuf is not None:
                    last_c = Image.frombytes("RGB", (BUBBLE, BUBBLE), cbuf)
            if last_v is None:  # clip produced nothing: black
                last_v = Image.new("RGB", (dw, dh), (0, 0, 0))
            yield last_v, last_c
    finally:
        video_it.close()
        if cam_it is not None:
            cam_it.close()


def render_video(guide: GuideData, assets: Assets, tts: TTSFn | None, workdir: str) -> RenderResult:
    os.makedirs(workdir, exist_ok=True)
    segments, speech = plan_segments(guide, assets, tts, workdir)
    rec_video = os.path.join(workdir, "recording.mp4")
    camera = os.path.join(workdir, "camera.mp4")
    camera_path = camera if os.path.isfile(camera) else None

    audio_path = os.path.join(workdir, "audio.wav")
    media.write_wav(audio_path, np.concatenate([s.audio for s in segments]))
    out = os.path.join(workdir, "video.mp4")
    thumb_path = os.path.join(workdir, "thumbnail.jpg")
    thumb_saved = False
    chapters: list[Chapter] = []

    enc = media.Encoder(out, audio_path)
    try:
        for seg in segments:
            if seg.step is not None:
                chapters.append(Chapter(seg.step.id, enc.frames * 1000 // FPS, strip_markdown(seg.step.title)))
            thumb_at = min(seg.frames - 1, int(1.5 * FPS)) if (seg.step is not None and not thumb_saved) else -1
            if seg.kind in ("slide", "card"):
                assert seg.still is not None
                for f in range(seg.frames):
                    enc.write(seg.still)
                    if f == thumb_at:
                        _save_thumb(seg.still, thumb_path)
                        thumb_saved = True
            elif seg.kind == "shot":
                assert seg.shot is not None
                for f in range(seg.frames):
                    frame = seg.shot.frame(f / FPS)
                    enc.write(frame)
                    if f == thumb_at:
                        _save_thumb(frame, thumb_path)
                        thumb_saved = True
            else:
                assert seg.rec is not None
                for f, (video, cam) in enumerate(_rec_frames(seg, rec_video, camera_path)):
                    frame = seg.rec.compose(f / FPS, video, cam)
                    enc.write(frame)
                    if f == thumb_at:
                        _save_thumb(frame, thumb_path)
                        thumb_saved = True
        enc.close()
    except BaseException:
        enc.abort()
        raise

    if speech.failures:
        log.warning("%d narration(s) rendered silent because TTS failed", speech.failures)
    return RenderResult(
        video_path=out,
        thumbnail_path=thumb_path if thumb_saved else None,
        duration_ms=enc.frames * 1000 // FPS,
        chapters=chapters,
    )


def _save_thumb(frame: bytes, path: str) -> None:
    Image.frombytes("RGB", (WIDTH, HEIGHT), frame).resize((1280, 720), Image.Resampling.LANCZOS).save(path, quality=85)


# ---------------------------------------------------------------- GIFs
GIF_W = 800
GIF_FPS = 12
GIF_S = 2.5


def _screenshot_gif(img: Image.Image, step: StepData, out_path: str, frames_dir: str) -> None:
    iw, ih = img.size
    h = max(2, int(round(ih * GIF_W / iw)) // 2 * 2)
    base = img.resize((GIF_W, h), Image.Resampling.LANCZOS)
    el = map_highlight(step.highlight, GIF_W, h) if step.action in ANNOTATED_ACTIONS else None
    ann = step.annotations or {}
    area = Rect(0, 0, GIF_W, h)
    os.makedirs(frames_dir, exist_ok=True)
    for f in range(int(GIF_S * GIF_FPS)):
        t = f / GIF_FPS
        frame = base.convert("RGBA")
        if el is not None:
            overlay = Image.new("RGBA", frame.size, (0, 0, 0, 0))
            if ann.get("box", True):
                draw_box(overlay, el, area)
            if ann.get("ripple", True):
                draw_ripple(overlay, el.cx, el.cy, (t - 0.3) / RIPPLE_S)
            frame = Image.alpha_composite(frame, overlay)
        frame.convert("RGB").save(os.path.join(frames_dir, f"{f:04d}.png"))
    media.frames_to_gif(frames_dir, out_path, GIF_FPS)


def render_gifs(guide: GuideData, assets: Assets, workdir: str) -> dict[str, str]:
    """Returns step_id -> local GIF path. Steps without media are skipped."""
    os.makedirs(workdir, exist_ok=True)
    rec = _prepare_recording(guide, assets, workdir)
    steps = sorted(guide.steps, key=lambda s: s.position)
    timestamps = [s.timestamp_ms for s in steps]
    out: dict[str, str] = {}
    for i, step in enumerate(steps):
        path = os.path.join(workdir, f"{step.id}.gif")
        try:
            if rec is not None:
                start, end = clip_window_ms(timestamps, i, step.clip_start_ms, step.clip_end_ms, rec.duration_ms)
                g_start = max(start, step.timestamp_ms - 1000)
                g_dur = max(500, min(int(GIF_S * 1000), end - g_start))
                media.clip_to_gif(rec.video, g_start, g_dur, path, GIF_W, GIF_FPS)
            else:
                img = _load_image(assets.screenshots.get(step.id))
                if img is None:
                    continue
                _screenshot_gif(img, step, path, os.path.join(workdir, f"frames-{step.id}"))
            out[step.id] = path
        except media.MediaError as e:
            log.warning("GIF failed for step %s: %s", step.id, e)
    return out
