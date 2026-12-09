# Render worker

Turns guides into narrated MP4 videos and per-step GIFs. Polls the `render_jobs` table, reads
screenshots and recordings from S3 (R2 / SeaweedFS), calls the TTS service, renders with
Pillow + FFmpeg, uploads the results and updates the rows.

## Run

```bash
docker compose up -d worker                        # in the repo root
# or locally (needs ffmpeg):
uv run --python 3.12 python -m worker.main         # forever
uv run --python 3.12 python -m worker.main --once  # one job
```

Env: `DATABASE_URL`, `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`,
`S3_FORCE_PATH_STYLE`, `TTS_URL`, `SERVICE_API_KEY` (Bearer for TTS, optional), `POLL_INTERVAL_S` (default 2).
Defaults point at the local docker-compose services.

## Jobs

Enqueue with `INSERT INTO render_jobs(guide_id, kind) VALUES (..., 'video' | 'gifs')`
(and set `guides.render_status = 'queued'` for video jobs).

| kind | Output | Rows updated |
|---|---|---|
| `video` | `guides/{id}/video.mp4`, `guides/{id}/thumbnail.jpg` | `guides.video_key, thumbnail_key, video_duration_ms, chapters, render_status='ready', rendered_at` |
| `gifs` | `guides/{id}/gifs/{step_id}.gif` | `steps.gif_key` |

Failures set `render_jobs.status='failed'` + `error`, and for video jobs `guides.render_status='failed'` + `render_error`.
Jobs left `running` by a crashed worker for 30 min are requeued (up to 3 attempts).

## The video

1920x1080, 25 fps, H.264 + AAC, `faststart`.

- **Intro / outro slides** (`intro_slide`, `outro_slide`): brand-colour cards narrated with `intro_narration` / `outro_narration`.
- **Screenshot steps**: caption with step number and title; `annotations` → `box` (highlight + spotlight),
  `arrow`, `ripple` (click animation), `zoom` (eases in toward the element). Length = `duration_ms`, or
  narration + 0.7 s (min 2.5 s). Missing screenshot → text card.
- **Recording steps** (`use_recording` and `recording_key`): the screen recording from
  `clip_start_ms`..`clip_end_ms` (default: 0.3 s before this step's action to 0.3 s before the next).
  Freezes on the last frame if narration is longer. Click ripple/box only when the recording matches the
  page viewport (tab recordings). Webcam bubble bottom-left when `show_camera` and `camera_key`.
- **Audio** (`audio_source`): `ai` = TTS of each narration, `mic` = the recording's own audio per clip
  (slides are silent; falls back to `ai` without a recording with audio), `none` = silent.
  If TTS fails for a step, that step is silent and the render continues.
- `chapters` = `[{step_id, start_ms, title}]` for the player's step list.

## Tests

```bash
uv run --python 3.12 --group dev pytest                       # unit + real ffmpeg renders
RUN_INTEGRATION=1 uv run --python 3.12 --group dev pytest     # + Postgres/S3/TTS from docker compose
```
