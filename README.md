# Guide generator

Record a workflow in Chrome and get an AI-written step-by-step guide and a narrated video, with an editor, exports and share links.

**Docs:** [Features & roadmap](docs/FEATURES.md) · [Tech stack](docs/TECH_STACK.md) · [AI server details](docs/AI_SERVER.md)

| Part | Port | What it does |
|---|---|---|
| `web/` | 3100 | Next.js app: accounts, workspaces, folders, editor, exports (PDF/HTML/Markdown), share pages, embed player |
| `services/worker` | — | Render worker: MP4 videos and per-step GIFs with FFmpeg. See [services/worker/README.md](services/worker/README.md) |
| `services/ai` | 8100 | Recorded clicks/inputs → step titles, descriptions, narration, guide title (gpt-oss or any OpenAI-compatible LLM) |
| `services/tts` | 8200 | Narration text → WAV voiceover (Kokoro-82M, Apache-2.0, runs on CPU) |
| `extension/` | — | Chrome extension: records steps, screen video, mic and webcam; uploads to the web app. See [extension/README.md](extension/README.md) |
| `postgres`, `s3` | 5442, 9100 | Postgres 16 and SeaweedFS (S3 API) for local development; use Cloudflare R2 in production |

## Run

```bash
cp .env.example .env          # set LLM_BASE_URL / LLM_API_KEY (and APP_URL, S3_*, GOOGLE_* for production)
docker compose up -d --build                  # LLM from a provider (Groq, OpenRouter, ...) or your own server
docker compose --profile gpu up -d --build    # also run gpt-oss locally on a GPU via vLLM
```

Then:

1. Open http://localhost:3100 and create an account. The database schema is applied when the web container starts.
2. Build and load the extension ([extension/README.md](extension/README.md)).
3. In the web app go to **Settings → Extension tokens**, create a token and paste it, with the
   workspace URL, into the extension's review page under **Connect your workspace**.
4. Record. When you press **Stop**, the recording uploads and the editor opens.

If Docker Desktop is installed but not running, use the system engine: `docker --context default compose up -d --build`.

### Develop without Docker for the web app

```bash
docker compose up -d postgres s3 ai tts
cd web && npm install && npm run migrate && npm run dev        # http://localhost:3100
cd services/worker && uv run --python 3.12 python -m worker.main
```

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
# Guidde-Alternative
