# Guide Recorder

**Record a workflow in Chrome once. Get a step-by-step written guide and a narrated how-to video, written by AI.**

Open source and self-hosted. Every model it uses has an open licence (gpt-oss, Kokoro TTS), so it can run on your own servers without per-seat fees.

![Guide editor with the rendered video, chapters and step list](docs/screenshots/editor.png)

## What it does

1. **Record.** Click *Start recording* in the Chrome extension and do the task as usual. It captures every click, input and page change, takes a screenshot of each step, and can record the screen, your microphone and a webcam bubble.
2. **AI writes the guide.** When you press *Stop*, the recording uploads. An LLM writes a title, a description and a voiceover line for each step, plus an intro and an outro.
3. **Edit.** Fix any text, reorder, merge or split steps, add highlights, arrows, click ripples and zooms, then pick a voice and a brand colour.
4. **Render and share.** The server renders a 1080p MP4 with AI narration and chapters. Share it with a link, embed it, or export the guide as PDF, HTML or Markdown.

| Library | Recorder extension |
|---|---|
| ![Guide library](docs/screenshots/library.png) | ![Chrome extension popup](docs/screenshots/extension.png) |

Light and dark themes follow the system setting, or can be switched in the app:

![Editor in dark mode](docs/screenshots/editor-dark.png)

## Features

- **Capture:** clicks, typing, dropdowns and navigation, with DOM details; iframes, including cross-origin ones; tab, window or full-screen video; pause, resume and discard. Password and card fields are blurred.
- **AI text:** step titles, descriptions and narration from gpt-oss-120b, or any OpenAI-compatible LLM. Typed values, passwords, tokens and emails are removed before anything reaches the model. If the LLM fails, template text is used, so a guide is always produced.
- **AI voiceover:** Kokoro-82M (Apache-2.0) on CPU, with 16 voices in 7 languages. You can also use your own recorded voice.
- **Editor:** autosave; rewrite one step or the whole guide with AI; annotations; trimming; intro and outro slides; brand colour; a steps rail that copes with 100+ steps.
- **Video:** rendered on the server with FFmpeg as H.264/AAC 1080p, with chapters and a thumbnail. The chapter list follows playback.
- **Export:** PDF, a single-file HTML page, Markdown (a zip with images), MP4, and a GIF for each step.
- **Sharing:** private (workspace members) or public links, a hosted player, iframe embeds and view counts.
- **Accounts:** email and password sign-in, with Google sign-in when configured; workspaces and folders; storage on any S3 API (SeaweedFS locally, Cloudflare R2 in production).

The full list and roadmap are in [docs/FEATURES.md](docs/FEATURES.md).

## How it fits together

```
Chrome extension ──upload──▶ web (Next.js, :3100) ──▶ Postgres + S3 storage
                                 │
                                 ├──▶ ai  (:8100)  recorded steps → titles, descriptions, narration
                                 └──▶ worker       narration → tts (:8200) → FFmpeg → MP4, GIFs
```

| Part | Port | What it does |
|---|---|---|
| `extension/` | — | Chrome extension (Manifest V3): records steps, screen video, mic and webcam, then uploads to the web app. See [extension/README.md](extension/README.md) |
| `web/` | 3100 | Next.js 16 / React 19 app: accounts, workspaces, folders, editor, exports, share pages, embed player |
| `services/ai` | 8100 | Python service: recorded actions → step text (gpt-oss or any OpenAI-compatible LLM) |
| `services/tts` | 8200 | Python service: narration text → WAV voiceover (Kokoro-82M) |
| `services/worker` | — | Render worker: MP4 videos and GIFs for each step, made with FFmpeg. See [services/worker/README.md](services/worker/README.md) |
| `postgres`, `s3` | 5442, 9100 | Postgres 16 and SeaweedFS (S3 API) for local development |

More detail: [Tech stack](docs/TECH_STACK.md) · [AI server](docs/AI_SERVER.md)

## Quick start

You need Docker and Chrome. In `.env`, set an LLM endpoint: Groq, OpenRouter, Together or your own server.

```bash
git clone https://github.com/Mohtashim-1/Guidde-Alternative.git
cd Guidde-Alternative
cp .env.example .env          # set LLM_BASE_URL / LLM_API_KEY (and APP_URL, S3_*, GOOGLE_* for production)
docker compose up -d --build                  # LLM from a provider
docker compose --profile gpu up -d --build    # or also run gpt-oss locally on a GPU via vLLM
```

If Docker Desktop is installed but not running, use the system engine: `docker --context default compose up -d --build`.

Then:

1. Open http://localhost:3100 and create an account. The database schema is applied when the web container starts.
2. Build the extension (`cd extension && npm install && npm run build`), then load `extension/dist` at `chrome://extensions` with **Developer mode → Load unpacked**.
3. While signed in to the web app, click the Guide Recorder icon and choose **Connect to workspace**. It links to your account automatically. You can also create a token under **Settings → Extension tokens** and paste it into the extension's settings.
4. Open the site you want to explain, click the extension, and press **Start recording**. When you press **Stop**, the guide opens in the editor.

### Develop the web app outside Docker

```bash
docker compose up -d postgres s3 ai tts worker
cd web
npm install
set -a && . ../.env && set +a          # the web app does not read ../.env by itself
npm run migrate
npm run dev                            # http://localhost:3100 (or: npm run build && npm start)
```

To run the worker outside Docker as well: `cd services/worker && uv run --python 3.12 python -m worker.main`.

### Render speed

Rendering runs one step after another. As a rough guide, a guide takes 1–1.5× the length of the finished video to render: a 100-step guide with a 10-minute video takes about 15 minutes. Splitting very long workflows into several guides keeps each one quick to render and easier to watch.

## API

### `POST /v1/guides/generate` (ai, :8100)

The Chrome extension sends one entry per captured action. The more DOM context, the better the text.

```json
{
  "app_name": "Acme CRM",
  "language": "English",
  "tone": "friendly",
  "steps": [
    {"index": 0, "action": "navigate", "url": "https://app.acme.com/settings", "page_title": "Settings | Acme"},
    {"index": 1, "action": "click", "element": {"tag": "button", "text": "Edit profile", "nearby_text": "Profile"}},
    {"index": 2, "action": "input", "element": {"tag": "input", "label": "Email", "input_type": "email"}, "value": "me@x.com"},
    {"index": 3, "action": "click", "element": {"tag": "button", "text": "Save changes"}}
  ]
}
```

Response:

```json
{
  "title": "How to update your profile email in Acme CRM",
  "summary": "...", "intro_narration": "...", "outro_narration": "...",
  "steps": [
    {"index": 1, "title": "Click **Edit profile**", "description": "...", "narration": "...", "needs_vision": false}
  ],
  "model": "openai/gpt-oss-120b",
  "used_fallback_for": []
}
```

- `needs_vision: true` means the element had no readable label (icon-only button, canvas). Send those steps' screenshots to a vision model (such as Qwen-VL) later.
- `used_fallback_for` lists steps where the LLM failed and template text was used. A guide is always returned, even when the LLM is down.
- To regenerate one step, send only that step.

**Privacy:** typed values are never sent to the LLM (`[user input]`), password/card/token fields become `[hidden]`, URL query strings are dropped, and emails and long numbers in page text are masked. See `services/ai/app/sanitize.py`.

### `POST /v1/tts` (tts, :8200)

```bash
curl -X POST localhost:8200/v1/tts -H 'content-type: application/json' \
  -d '{"text": "Next, click Save changes.", "voice": "af_heart", "speed": 1.0}' -o step.wav
```

Returns `audio/wav` (24 kHz mono). The `X-Audio-Duration-Ms` header gives the clip length, which the render worker uses to time each step. `GET /v1/voices` lists voices: English US/UK, Spanish, French, Hindi, Italian, Portuguese.

Speed on CPU is roughly real time (about 4 s of compute for 3.5 s of audio on the first request). Run more `tts` replicas to handle more load.

### Auth

Set `SERVICE_API_KEY` in `.env` and both services require `Authorization: Bearer <key>`. Don't expose these ports publicly without it.

## Tests

```bash
cd services/ai && uv run --python 3.12 --group dev pytest       # AI service
cd services/worker && uv run --python 3.12 --group dev pytest   # render worker (RUN_INTEGRATION=1 for the FFmpeg test)
cd web && npm run build && npm start & BASE_URL=http://localhost:3100 npm test   # web API, against a running app
cd extension && npm test && npm run test:e2e && node test/e2e-phase1.mjs          # extension, in real Chrome
```

`test/e2e-phase1.mjs` covers iframes, pause/resume, discard, screen + mic + webcam recording (Chrome's
fake devices) and the upload to the web app.

## Choosing the LLM

| Option | When |
|---|---|
| gpt-oss-120b through a provider (Groq, OpenRouter, Together) | MVP: cents per guide, no GPU |
| gpt-oss-20b self-hosted (16–24 GB GPU) | Try it first; step text is a simple task |
| gpt-oss-120b self-hosted (80 GB GPU) | When volume keeps a GPU busy |

All three use the same code. Only `LLM_BASE_URL` and `LLM_MODEL` change.

## Licence notes

All third-party parts have permissive licences: gpt-oss (Apache-2.0), Kokoro-82M (Apache-2.0), the Inter font (OFL) and icons drawn from Lucide (ISC).
