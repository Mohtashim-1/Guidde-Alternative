"""All SQL the worker runs. Schema: db/migrations/001_init.sql."""

from __future__ import annotations

import json
from typing import Any

import psycopg
from psycopg.rows import dict_row

from .models import Chapter, GuideData, StepData


def connect(url: str) -> psycopg.Connection:
    return psycopg.connect(url, autocommit=True, row_factory=dict_row)


def requeue_stale(conn: psycopg.Connection, older_than_min: int = 30, max_attempts: int = 3) -> int:
    """Jobs left 'running' by a crashed worker go back to the queue (or fail after max attempts)."""
    cur = conn.execute(
        """UPDATE render_jobs SET status = 'queued', started_at = NULL
           WHERE status = 'running' AND started_at < now() - make_interval(mins => %s) AND attempts < %s""",
        (older_than_min, max_attempts),
    )
    conn.execute(
        """UPDATE render_jobs SET status = 'failed', error = 'gave up after repeated crashes', finished_at = now()
           WHERE status = 'running' AND started_at < now() - make_interval(mins => %s) AND attempts >= %s""",
        (older_than_min, max_attempts),
    )
    return cur.rowcount


def claim_job(conn: psycopg.Connection, only_guide: str | None = None) -> dict[str, Any] | None:
    """Atomically take the oldest queued job (optionally only for one guide: tests / debugging)."""
    job = conn.execute(
        """UPDATE render_jobs SET status = 'running', started_at = now(), attempts = attempts + 1
           WHERE id = (SELECT id FROM render_jobs
                       WHERE status = 'queued' AND (%(g)s::uuid IS NULL OR guide_id = %(g)s::uuid)
                       ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1)
           RETURNING id, guide_id, kind, attempts""",
        {"g": only_guide},
    ).fetchone()
    if job and job["kind"] == "video":
        conn.execute(
            "UPDATE guides SET render_status = 'rendering', render_error = NULL, updated_at = now() WHERE id = %s",
            (job["guide_id"],),
        )
    return job


def load_guide(conn: psycopg.Connection, guide_id: str) -> GuideData | None:
    g = conn.execute("SELECT * FROM guides WHERE id = %s", (guide_id,)).fetchone()
    if g is None:
        return None
    rows = conn.execute("SELECT * FROM steps WHERE guide_id = %s ORDER BY position, created_at", (guide_id,)).fetchall()
    steps = [
        StepData(
            id=str(r["id"]),
            position=r["position"],
            action=r["action"],
            title=r["title"] or "",
            narration=r["narration"] or "",
            timestamp_ms=r["timestamp_ms"] or 0,
            highlight=r["highlight"],
            annotations=r["annotations"] or {},
            duration_ms=r["duration_ms"],
            clip_start_ms=r["clip_start_ms"],
            clip_end_ms=r["clip_end_ms"],
            screenshot_key=r["screenshot_key"],
        )
        for r in rows
    ]
    return GuideData(
        id=str(g["id"]),
        title=g["title"],
        summary=g["summary"],
        intro_narration=g["intro_narration"],
        outro_narration=g["outro_narration"],
        voice=g["voice"],
        intro_slide=g["intro_slide"],
        outro_slide=g["outro_slide"],
        audio_source=g["audio_source"],
        use_recording=g["use_recording"],
        show_camera=g["show_camera"],
        brand_color=g["brand_color"],
        recording_key=g["recording_key"],
        camera_key=g["camera_key"],
        recording_has_audio=g["recording_has_audio"],
        steps=steps,
    )


def complete_video(
    conn: psycopg.Connection,
    job_id: str,
    guide_id: str,
    video_key: str,
    thumbnail_key: str | None,
    duration_ms: int,
    chapters: list[Chapter],
) -> None:
    with conn.transaction():
        conn.execute(
            """UPDATE guides SET video_key = %s, thumbnail_key = %s, video_duration_ms = %s, chapters = %s::jsonb,
                   render_status = 'ready', render_error = NULL, rendered_at = now(), updated_at = now()
               WHERE id = %s""",
            (
                video_key,
                thumbnail_key,
                duration_ms,
                json.dumps([{"step_id": c.step_id, "start_ms": c.start_ms, "title": c.title} for c in chapters]),
                guide_id,
            ),
        )
        conn.execute("UPDATE render_jobs SET status = 'done', error = NULL, finished_at = now() WHERE id = %s", (job_id,))


def complete_gifs(conn: psycopg.Connection, job_id: str, gif_keys: dict[str, str]) -> None:
    with conn.transaction():
        for step_id, key in gif_keys.items():
            conn.execute("UPDATE steps SET gif_key = %s WHERE id = %s", (key, step_id))
        conn.execute("UPDATE render_jobs SET status = 'done', error = NULL, finished_at = now() WHERE id = %s", (job_id,))


def fail_job(conn: psycopg.Connection, job: dict[str, Any], error: str) -> None:
    error = error[:500]
    with conn.transaction():
        conn.execute(
            "UPDATE render_jobs SET status = 'failed', error = %s, finished_at = now() WHERE id = %s",
            (error, job["id"]),
        )
        if job["kind"] == "video":
            conn.execute(
                "UPDATE guides SET render_status = 'failed', render_error = %s, updated_at = now() WHERE id = %s",
                (error, job["guide_id"]),
            )
