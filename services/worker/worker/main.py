"""Job loop: claim render_jobs, download assets, render, upload, update rows.

    python -m worker.main          # run forever
    python -m worker.main --once   # process at most one job (handy for tests / cron)
"""

from __future__ import annotations

import logging
import os
import signal
import sys
import tempfile
import time
from typing import Any

import psycopg

from . import db
from .config import Config
from .models import Assets, GuideData
from .render import render_gifs, render_video
from .storage import Storage
from .tts import TTSClient

log = logging.getLogger("worker")


def guide_prefix(guide_id: str) -> str:
    return f"guides/{guide_id}"


def download_assets(storage: Storage, guide: GuideData, workdir: str) -> Assets:
    assets = Assets()
    shots = os.path.join(workdir, "shots")
    os.makedirs(shots, exist_ok=True)
    for s in guide.steps:
        if s.screenshot_key:
            path = os.path.join(shots, f"{s.id}.jpg")
            if storage.download(s.screenshot_key, path):
                assets.screenshots[s.id] = path
    if guide.recording_key and guide.use_recording:
        path = os.path.join(workdir, "recording.webm")
        if storage.download(guide.recording_key, path):
            assets.recording = path
    if guide.camera_key and guide.show_camera and assets.recording:
        path = os.path.join(workdir, "camera.webm")
        if storage.download(guide.camera_key, path):
            assets.camera = path
    return assets


def process_job(job: dict[str, Any], conn: psycopg.Connection, storage: Storage, tts: TTSClient | None) -> None:
    guide_id = str(job["guide_id"])
    guide = db.load_guide(conn, guide_id)
    if guide is None:
        raise RuntimeError("guide no longer exists")
    if not guide.steps:
        raise RuntimeError("guide has no steps")
    with tempfile.TemporaryDirectory(prefix=f"render-{guide_id[:8]}-") as tmp:
        assets = download_assets(storage, guide, tmp)
        work = os.path.join(tmp, "out")
        prefix = guide_prefix(guide_id)
        if job["kind"] == "video":
            started = time.monotonic()
            result = render_video(guide, assets, tts, work)
            video_key = f"{prefix}/video.mp4"
            storage.upload(result.video_path, video_key, "video/mp4")
            thumb_key = None
            if result.thumbnail_path:
                thumb_key = f"{prefix}/thumbnail.jpg"
                storage.upload(result.thumbnail_path, thumb_key, "image/jpeg")
            db.complete_video(conn, str(job["id"]), guide_id, video_key, thumb_key, result.duration_ms, result.chapters)
            log.info("video ready for %s: %.1fs video in %.1fs", guide_id, result.duration_ms / 1000, time.monotonic() - started)
        elif job["kind"] == "gifs":
            gifs = render_gifs(guide, assets, work)
            keys: dict[str, str] = {}
            for step_id, path in gifs.items():
                key = f"{prefix}/gifs/{step_id}.gif"
                storage.upload(path, key, "image/gif")
                keys[step_id] = key
            db.complete_gifs(conn, str(job["id"]), keys)
            log.info("%d GIFs ready for %s", len(keys), guide_id)
        else:
            raise RuntimeError(f"unknown job kind {job['kind']!r}")


def run_once(
    cfg: Config, conn: psycopg.Connection, storage: Storage, tts: TTSClient | None, only_guide: str | None = None
) -> bool:
    """Process one queued job. Returns True if a job was found."""
    job = db.claim_job(conn, only_guide)
    if job is None:
        return False
    log.info("job %s (%s) for guide %s, attempt %d", job["id"], job["kind"], job["guide_id"], job["attempts"])
    try:
        process_job(job, conn, storage, tts)
    except Exception as e:  # noqa: BLE001 - any failure is recorded on the job
        log.exception("job %s failed", job["id"])
        try:
            db.fail_job(conn, job, f"{type(e).__name__}: {e}")
        except Exception:  # noqa: BLE001
            log.exception("could not record failure for job %s", job["id"])
    return True


class Stop:
    requested = False


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    argv = sys.argv[1:] if argv is None else argv
    once = "--once" in argv
    cfg = Config.from_env()

    def handle(signum, _frame):
        log.info("signal %s: finishing current job, then exiting", signum)
        Stop.requested = True

    signal.signal(signal.SIGTERM, handle)
    signal.signal(signal.SIGINT, handle)

    storage = Storage(cfg)
    tts = TTSClient(cfg.tts_url, cfg.service_api_key)
    conn: psycopg.Connection | None = None
    bucket_ready = False
    while not Stop.requested:
        try:
            if conn is None or conn.closed:
                conn = db.connect(cfg.database_url)
                n = db.requeue_stale(conn)
                if n:
                    log.info("requeued %d stale job(s)", n)
            if not bucket_ready:
                storage.ensure_bucket()
                bucket_ready = True
            found = run_once(cfg, conn, storage, tts)
            if once:
                return 0
            if not found:
                time.sleep(cfg.poll_interval_s)
        except (psycopg.OperationalError, OSError) as e:
            log.warning("database/storage unavailable (%s); retrying in 5s", e)
            if conn is not None and not conn.closed:
                conn.close()
            conn = None
            if once:
                return 1
            time.sleep(5)
        except Exception:  # noqa: BLE001 - keep the worker alive
            log.exception("unexpected error in job loop")
            if once:
                return 1
            time.sleep(cfg.poll_interval_s)
    if conn is not None:
        conn.close()
    tts.close()
    log.info("worker stopped")
    return 0


if __name__ == "__main__":
    sys.exit(main())
