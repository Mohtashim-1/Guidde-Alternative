from __future__ import annotations

import pytest
from PIL import Image

from conftest import ffprobe_json, make_screenshot, make_webm, sine_tts
from worker.layout import FPS, frames_for, slide_seconds, step_seconds
from worker.models import Assets, GuideData, StepData
from worker.render import render_gifs, render_video

HL = {"x": 900, "y": 600, "width": 160, "height": 48, "viewport_width": 1280, "viewport_height": 800, "device_pixel_ratio": 1}


def two_step_guide(**kw) -> GuideData:
    base = dict(
        id="g1",
        title="How to save your profile",
        summary="Update your details and save them.",
        intro_narration="In this guide you will save your profile.",
        outro_narration="All done.",
        steps=[
            StepData(id="s1", position=0, action="navigate", title="Go to the **Settings** page",
                     narration="First, open the settings page.", timestamp_ms=0),
            StepData(id="s2", position=1, action="click", title="Click **Save changes**",
                     narration="Then click save changes.", timestamp_ms=2000, highlight=HL,
                     annotations={"box": True, "arrow": True, "ripple": True, "zoom": True}),
        ],
    )
    base.update(kw)
    return GuideData(**base)


def speech_s(text: str) -> float:
    """Narration length produced by sine_tts (0.3 s/word) plus the renderer's lead-in."""
    return len(text.split()) * 0.3 + 0.2


def step_frames(text: str, min_clip_s: float = 0.0) -> int:
    return frames_for(max(min_clip_s, step_seconds(None, speech_s(text))))


def slide_frames(text: str) -> int:
    return frames_for(slide_seconds(speech_s(text) if text else 0))


def streams(info, kind):
    return [s for s in info["streams"] if s["codec_type"] == kind]


def test_two_step_video_with_slides(tmp_path):
    shots = {"s1": str(make_screenshot(tmp_path / "s1.jpg")), "s2": str(make_screenshot(tmp_path / "s2.jpg"))}
    tts = sine_tts()
    res = render_video(two_step_guide(), Assets(screenshots=shots), tts, str(tmp_path / "out"))

    info = ffprobe_json(res.video_path)
    v, a = streams(info, "video"), streams(info, "audio")
    assert v[0]["codec_name"] == "h264" and (v[0]["width"], v[0]["height"]) == (1920, 1080)
    assert v[0]["pix_fmt"] == "yuv420p"
    assert a[0]["codec_name"] == "aac"
    g = two_step_guide()
    frames = [slide_frames(g.intro_narration), step_frames(g.steps[0].narration), step_frames(g.steps[1].narration),
              slide_frames(g.outro_narration)]
    expected_ms = sum(frames) * 1000 // FPS
    assert res.duration_ms == expected_ms
    assert float(info["format"]["duration"]) == pytest.approx(expected_ms / 1000, abs=0.15)
    assert [c.step_id for c in res.chapters] == ["s1", "s2"]
    assert res.chapters[0].start_ms == frames[0] * 1000 // FPS and res.chapters[1].title == "Click Save changes"
    assert Image.open(res.thumbnail_path).size == (1280, 720)
    assert len(tts.calls) == 4


def test_explicit_duration_missing_screenshot_and_no_slides(tmp_path):
    g = two_step_guide(intro_slide=False, outro_slide=False)
    g.steps[0].duration_ms = 1000
    res = render_video(g, Assets(screenshots={}), sine_tts(), str(tmp_path / "out"))  # both steps -> text cards
    assert res.duration_ms == pytest.approx(1000 + 2500, abs=60)
    assert res.chapters[0].start_ms == 0


def test_tts_failure_renders_silence_not_error(tmp_path):
    def broken(text, voice):
        raise RuntimeError("tts down")

    res = render_video(two_step_guide(intro_slide=False, outro_slide=False), Assets(), broken, str(tmp_path / "out"))
    assert res.duration_ms == pytest.approx(5000, abs=60)  # two minimum-length steps


def test_audio_source_none_skips_tts(tmp_path):
    tts = sine_tts()
    render_video(two_step_guide(audio_source="none"), Assets(), tts, str(tmp_path / "out"))
    assert tts.calls == []


def test_recording_mode_with_camera_and_mic(tmp_path):
    rec = make_webm(tmp_path / "rec.webm", 6, "1280x800", "testsrc", audio=True)
    cam = make_webm(tmp_path / "cam.webm", 6, "640x480", "testsrc2", audio=False)
    g = two_step_guide(audio_source="mic", recording_has_audio=True, recording_key="k", camera_key="k2",
                       intro_slide=False, outro_slide=True, outro_narration="")
    res = render_video(g, Assets(recording=str(rec), camera=str(cam)), sine_tts(), str(tmp_path / "out"))
    info = ffprobe_json(res.video_path)
    # mic mode: step durations follow the clips: s1 [0,1700), s2 [1700, 5000) -> 1.7 + 3.3 ; outro 3.0
    assert float(info["format"]["duration"]) == pytest.approx(1.7 + 3.3 + 3.0, abs=0.2)
    assert streams(info, "audio")
    # The camera bubble is drawn bottom-left: that area must differ from the plain dark background.
    import subprocess

    png = tmp_path / "frame.png"
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", "2.5", "-i", res.video_path, "-frames:v", "1", str(png)], check=True)
    px = Image.open(png).convert("RGB").getpixel((50 + 120, 1080 - 150 - 240 - 24 + 120))
    assert px != (15, 23, 42)


def test_recording_mode_ai_narration_extends_short_clip(tmp_path):
    rec = make_webm(tmp_path / "rec.webm", 3, "1280x800", "testsrc", audio=False)
    g = two_step_guide(intro_slide=False, outro_slide=False, recording_key="k")
    g.steps[1].narration = " ".join(["word"] * 20)  # 6 s narration, clip is only ~1.3 s
    res = render_video(g, Assets(recording=str(rec)), sine_tts(), str(tmp_path / "out"))
    # Each step lasts max(clip, narration): s1 clip 1.7 s, s2 clip [1700, 3000) = 1.3 s.
    expected = step_frames(g.steps[0].narration, 1.7) + step_frames(g.steps[1].narration, 1.3)
    assert res.duration_ms == expected * 1000 // FPS


def test_broken_recording_falls_back_to_screenshots(tmp_path):
    bad = tmp_path / "rec.webm"
    bad.write_bytes(b"not a video")
    g = two_step_guide(intro_slide=False, outro_slide=False, recording_key="k")
    res = render_video(g, Assets(recording=str(bad)), sine_tts(), str(tmp_path / "out"))
    assert res.duration_ms > 0


def test_gifs_from_screenshots_and_recording(tmp_path):
    shots = {"s2": str(make_screenshot(tmp_path / "s2.jpg"))}
    gifs = render_gifs(two_step_guide(), Assets(screenshots=shots), str(tmp_path / "gifs"))
    assert set(gifs) == {"s2"}  # s1 has no screenshot -> skipped
    im = Image.open(gifs["s2"])
    assert im.format == "GIF" and im.size[0] == 800 and im.n_frames == 30

    rec = make_webm(tmp_path / "rec.webm", 5, "1280x800", "testsrc", audio=False)
    gifs = render_gifs(two_step_guide(recording_key="k"), Assets(recording=str(rec)), str(tmp_path / "gifs2"))
    assert set(gifs) == {"s1", "s2"}
    assert Image.open(gifs["s2"]).n_frames > 10
