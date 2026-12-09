import pytest

from worker.layout import (
    MIN_STEP_S,
    Rect,
    clip_window_ms,
    content_area,
    ease_in_out,
    fit_rect,
    frames_for,
    map_highlight,
    map_point,
    parse_color,
    step_seconds,
    strip_markdown,
    zoom_factor_for,
    zoom_window,
)

HL = {"x": 100, "y": 50, "width": 200, "height": 40, "viewport_width": 1280, "viewport_height": 800, "device_pixel_ratio": 2}


def test_fit_rect_keeps_aspect_and_centres():
    area = Rect(0, 0, 1000, 500)
    r = fit_rect(1280, 800, area)
    assert r.h == pytest.approx(500) and r.w == pytest.approx(800)
    assert r.x == pytest.approx(100) and r.y == 0
    even = fit_rect(1279, 801, content_area(), even=True)
    assert int(even.w) % 2 == 0 and int(even.h) % 2 == 0


def test_map_highlight_scales_css_px_to_image_px_with_dpr():
    # Screenshot at DPR 2 is 2560x1600 for a 1280x800 viewport.
    r = map_highlight(HL, 2560, 1600)
    assert (r.x, r.y, r.w, r.h) == (200, 100, 400, 80)


def test_map_highlight_rejects_bad_or_offscreen():
    assert map_highlight(None, 100, 100) is None
    assert map_highlight({**HL, "viewport_width": 0}, 100, 100) is None
    assert map_highlight({**HL, "y": 5000}, 1280, 800) is None
    clipped = map_highlight({**HL, "x": -100}, 1280, 800)  # partly off-screen -> clipped
    assert clipped.x == 0 and clipped.w == 100


def test_zoom_window_is_clamped_inside_image():
    w = zoom_window(1280, 800, 10, 10, 2.0)  # element in the corner
    assert (w.x, w.y, w.w, w.h) == (0, 0, 640, 400)
    w = zoom_window(1280, 800, 1270, 790, 2.0)
    assert w.x2 == 1280 and w.y2 == 800
    assert zoom_window(1280, 800, 600, 400, 0.5).w == 1280  # never zoom out


def test_zoom_factor_smaller_for_big_elements():
    assert zoom_factor_for(Rect(0, 0, 100, 30), 1280, 800) == 1.6
    assert zoom_factor_for(Rect(0, 0, 1000, 600), 1280, 800) == 1.0


def test_map_point_through_crop():
    crop, dest = Rect(100, 100, 200, 100), Rect(0, 0, 400, 200)
    assert map_point(200, 150, crop, dest) == (200, 100)


def test_easing_and_frames():
    assert ease_in_out(0) == 0 and ease_in_out(1) == 1 and ease_in_out(0.5) == pytest.approx(0.5)
    assert ease_in_out(-1) == 0 and ease_in_out(2) == 1
    assert frames_for(1.0) == 25 and frames_for(0) == 1


def test_step_seconds():
    assert step_seconds(None, 0) == MIN_STEP_S
    assert step_seconds(None, 4.0) == pytest.approx(4.7)
    assert step_seconds(1500, 10.0) == 1.5  # explicit duration wins (trim)


def test_clip_window_defaults_and_trims():
    ts = [0, 2000, 5000]
    assert clip_window_ms(ts, 0, None, None, 10_000) == (0, 1700)
    assert clip_window_ms(ts, 1, None, None, 10_000) == (1700, 4700)
    assert clip_window_ms(ts, 2, None, None, 6000) == (4700, 6000)  # capped to recording
    assert clip_window_ms(ts, 1, 1000, 3000, 10_000) == (1000, 3000)  # explicit trim
    s, e = clip_window_ms([0, 100], 0, None, None, 10_000)  # tiny gap -> at least 0.5 s
    assert e - s == 500


def test_strip_markdown_and_colors():
    assert strip_markdown("Click **Save changes** now") == "Click Save changes now"
    assert strip_markdown("Open `Settings` _tab_") == "Open Settings tab"
    assert parse_color("#fff") == (255, 255, 255)
    assert parse_color("1f6feb") == (31, 111, 235)
    assert parse_color("nope") == (31, 111, 235)
