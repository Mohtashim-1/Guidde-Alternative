# Guide generator

A Chrome extension and two services that turn a recorded browser workflow into a narrated step-by-step guide.

**Docs:** [Features & roadmap](docs/FEATURES.md) · [Tech stack](docs/TECH_STACK.md) · [AI server details](docs/AI_SERVER.md)

| Service | Port | What it does |
|---|---|---|
| `services/ai` | 8100 | Recorded clicks/inputs → step titles, descriptions, narration, guide title (gpt-oss or any OpenAI-compatible LLM) |
| `services/tts` | 8200 | Narration text → WAV voiceover (Kokoro-82M, Apache-2.0, runs on CPU) |
| `extension/` | — | Chrome extension: records the workflow, review page, export. See [extension/README.md](extension/README.md) |

## Run

```bash
cp .env.example .env          # set LLM_BASE_URL / LLM_API_KEY
docker compose up -d --build                  # LLM from a provider (Groq, OpenRouter, ...)
docker compose --profile gpu up -d --build    # also run gpt-oss locally on a GPU via vLLM
```

If Docker Desktop is installed but not running, use the system engine: `docker --context default compose up -d --build`.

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

## Develop

```bash
cd services/ai && uv run --python 3.12 --group dev pytest
```

## Choosing the LLM

| Option | When |
|---|---|
| gpt-oss-120b through a provider (Groq, OpenRouter, Together) | MVP: cents per guide, no GPU |
| gpt-oss-20b self-hosted (16–24 GB GPU) | Try it first; step text is a simple task |
| gpt-oss-120b self-hosted (80 GB GPU) | When volume keeps a GPU busy |

All three use the same code. Only `LLM_BASE_URL` and `LLM_MODEL` change.
