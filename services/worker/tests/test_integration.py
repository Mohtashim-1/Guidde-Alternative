"""Full job against local Postgres + SeaweedFS + TTS. Run with RUN_INTEGRATION=1."""

from __future__ import annotations

import json
import os
import uuid

import pytest

from conftest import ffprobe_json, make_screenshot

pytestmark = pytest.mark.skipif(os.environ.get("RUN_INTEGRATION") != "1", reason="set RUN_INTEGRATION=1")


def test_video_and_gif_jobs_end_to_end(tmp_path):
    from worker import db
    from worker.config import Config
    from worker.main import run_once
    from worker.storage import Storage
    from worker.tts import TTSClient

    cfg = Config.from_env()
    conn = db.connect(cfg.database_url)
    storage = Storage(cfg)
    storage.ensure_bucket()
    tts = TTSClient(cfg.tts_url, cfg.service_api_key)

    ws = conn.execute("INSERT INTO workspaces(name) VALUES ('worker-it') RETURNING id").fetchone()["id"]
    guide = conn.execute(
        """INSERT INTO guides(workspace_id, title, summary, intro_narration, outro_narration, render_status)
           VALUES (%s, 'How to save your profile', 'Save your profile in two steps.',
                   'Here is how to save your profile.', 'You are done.', 'queued') RETURNING id""",
        (ws,),
    ).fetchone()["id"]
    hl = {"x": 900, "y": 600, "width": 160, "height": 48, "viewport_width": 1280, "viewport_height": 800, "device_pixel_ratio": 1}
    keys: list[str] = []
    step_ids = []
    for pos, (action, title, narration, h) in enumerate([
        ("navigate", "Go to the **Settings** page", "Open the settings page.", None),
        ("click", "Click **Save changes**", "Click save changes.", hl),
    ]):
        sid = str(uuid.uuid4())
        key = f"guides/{guide}/steps/{sid}.jpg"
        storage.s3.upload_file(str(make_screenshot(tmp_path / f"{sid}.jpg")), cfg.s3_bucket, key)
        keys.append(key)
        conn.execute(
            """INSERT INTO steps(id, guide_id, position, action, timestamp_ms, title, narration, highlight, screenshot_key)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s)""",
            (sid, guide, pos, action, pos * 2000, title, narration, json.dumps(h) if h else None, key),
        )
        step_ids.append(sid)
    try:
        conn.execute("INSERT INTO render_jobs(guide_id, kind) VALUES (%s, 'video')", (guide,))
        assert run_once(cfg, conn, storage, tts, only_guide=str(guide))

        g = conn.execute("SELECT * FROM guides WHERE id = %s", (guide,)).fetchone()
        assert g["render_status"] == "ready", g["render_error"]
        assert g["video_key"] == f"guides/{guide}/video.mp4" and g["thumbnail_key"]
        assert g["video_duration_ms"] > 5000
        assert [c["step_id"] for c in g["chapters"]] == step_ids
        job = conn.execute("SELECT * FROM render_jobs WHERE guide_id = %s", (guide,)).fetchone()
        assert job["status"] == "done" and job["attempts"] == 1

        local = tmp_path / "dl.mp4"
        storage.s3.download_file(cfg.s3_bucket, g["video_key"], str(local))
        head = storage.s3.head_object(Bucket=cfg.s3_bucket, Key=g["video_key"])
        assert head["ContentType"] == "video/mp4"
        info = ffprobe_json(local)
        assert {s["codec_type"] for s in info["streams"]} == {"video", "audio"}
        # Real TTS speech, not silence: narration made the steps longer than the 2.5 s minimum.
        assert abs(float(info["format"]["duration"]) * 1000 - g["video_duration_ms"]) < 200

        conn.execute("INSERT INTO render_jobs(guide_id, kind) VALUES (%s, 'gifs')", (guide,))
        assert run_once(cfg, conn, storage, tts, only_guide=str(guide))
        gif_keys = [r["gif_key"] for r in conn.execute("SELECT gif_key FROM steps WHERE guide_id = %s ORDER BY position", (guide,))]
        assert all(gif_keys), gif_keys
        assert conn.execute("SELECT render_status FROM guides WHERE id = %s", (guide,)).fetchone()["render_status"] == "ready"

        # A failing job is recorded, not raised.
        conn.execute("DELETE FROM steps WHERE guide_id = %s", (guide,))
        conn.execute("INSERT INTO render_jobs(guide_id, kind) VALUES (%s, 'video')", (guide,))
        assert run_once(cfg, conn, storage, tts, only_guide=str(guide))
        g = conn.execute("SELECT render_status, render_error FROM guides WHERE id = %s", (guide,)).fetchone()
        assert g["render_status"] == "failed" and "no steps" in g["render_error"]
        keys += [f"guides/{guide}/video.mp4", f"guides/{guide}/thumbnail.jpg"] + [k for k in gif_keys if k]
    finally:
        for k in keys:
            storage.delete(k)
        conn.execute("DELETE FROM workspaces WHERE id = %s", (ws,))  # cascades guides, steps, jobs
        conn.close()
        tts.close()
