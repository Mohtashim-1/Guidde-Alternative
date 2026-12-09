# AI server

Two services, both in Docker:

| Service | Port | Purpose |
|---|---|---|
| `services/ai` | 8100 | Recorded actions → step text and narration (gpt-oss-120b) |
| `services/tts` | 8200 | Narration → WAV voiceover (Kokoro-82M) |

## LLM: gpt-oss-120b

**Good at:** writing step text from DOM details, narration, summaries, translation, and returning JSON.

**Limit: text only.** It cannot read screenshots. Steps where the clicked element has no readable
label (icon-only buttons, canvas apps like Figma or Google Sheets, desktop recordings) get vague
text. The service marks these `needs_vision: true`. The plan is to send their cropped screenshot
to a small open vision model (Qwen2.5-VL-7B or Qwen3-VL).

**Hardware for self-hosting:**
- gpt-oss-120b: one 80 GB GPU (H100 or A100). About $2/hour rented, roughly $1,500/month if always on.
- gpt-oss-20b: one 16–24 GB GPU. Try it first, since step text is a simple task.

Serve it with vLLM, which gives an OpenAI-compatible API. The AI service only needs
`LLM_BASE_URL` and `LLM_MODEL`, so self-hosted, a provider or another model are interchangeable.

## How step generation works

1. **Sanitize** ([sanitize.py](../services/ai/app/sanitize.py)): typed text becomes `[user input]`,
   password/card/token fields become `[hidden]`, URL query strings are dropped, emails and long
   numbers in page text are masked.
2. **Chunk:** steps are sent in groups of 20 (`STEPS_PER_CHUNK`). Each group gets the last 5 step
   titles for continuity.
3. **Generate** ([prompts.py](../services/ai/app/prompts.py)): the model returns JSON with a title,
   description, narration and `needs_vision` for each step. Page text is treated as data, not instructions.
4. **Validate:** output is checked against the schema and retried up to 2 times.
5. **Fallback** ([fallback.py](../services/ai/app/fallback.py)): any step still missing gets template
   text ("Click **Save changes**"). Its index is listed in `used_fallback_for`.
6. **Meta:** one more call writes the guide title, summary and intro/outro narration.

## Input format (what the extension must send)

`POST /v1/guides/generate`

```json
{
  "app_name": "Acme CRM",
  "language": "English",
  "tone": "friendly",
  "audience": "new support agents",
  "steps": [
    {
      "index": 1,
      "action": "click",
      "timestamp_ms": 4200,
      "url": "https://app.acme.com/settings",
      "page_title": "Settings | Acme",
      "element": {
        "tag": "button",
        "role": "button",
        "text": "Edit profile",
        "aria_label": null,
        "label": null,
        "placeholder": null,
        "nearby_text": "Profile",
        "breadcrumb": ["Settings", "Profile"],
        "selector": "#profile button.edit"
      },
      "value": null,
      "key": null,
      "screenshot_url": "https://cdn.example.com/rec/123/step-1.png"
    }
  ]
}
```

`action` is one of `click`, `input`, `select`, `navigate`, `keypress`, `submit`, `scroll`, `hover`.
All `element` fields are optional, but each one improves the text. Up to 500 steps per request.

## Output format

```json
{
  "title": "How to update your profile in Acme CRM",
  "summary": "...",
  "intro_narration": "...",
  "outro_narration": "...",
  "steps": [
    {
      "index": 1,
      "title": "Click **Edit profile**",
      "description": "The button is in the Profile section of Settings.",
      "narration": "First, click Edit profile.",
      "needs_vision": false
    }
  ],
  "model": "openai/gpt-oss-120b",
  "used_fallback_for": []
}
```

To regenerate one step, send only that step.

## TTS: Kokoro-82M

`POST /v1/tts` with `{"text": "...", "voice": "af_heart", "speed": 1.0}` returns `audio/wav`
(24 kHz, mono). The `X-Audio-Duration-Ms` header gives the clip length. `GET /v1/voices` lists voices.

- Runs on CPU at about real time (measured: 3.5 s of audio in about 4 s).
- One synthesis at a time per container. Run more replicas for more load.
- Model weights are baked into the Docker image, so no downloads at runtime.

### Open-source TTS licenses

Only commercially usable models are allowed in this product.

| Model | License | Quality | Hardware | Use |
|---|---|---|---|---|
| Kokoro-82M | Apache 2.0 ✅ | Very good | CPU | Default (in use) |
| Chatterbox (Resemble AI) | MIT ✅ | Excellent | GPU recommended | Premium voices, more languages |
| Piper | MIT ✅ | OK, robotic | CPU, very fast | Fallback |
| Orpheus TTS | Apache 2.0 ✅ | Very natural | GPU | Option |
| XTTS-v2 (Coqui) | CPML ❌ non-commercial | Great | GPU | Do not use |
| F5-TTS | CC-BY-NC ❌ non-commercial | Great | GPU | Do not use |

## Configuration

All settings are in `.env` (template: [.env.example](../.env.example)).

| Variable | Meaning |
|---|---|
| `LLM_BASE_URL` | OpenAI-compatible endpoint, ending in `/v1` |
| `LLM_API_KEY` | Bearer key, if the endpoint uses one |
| `LLM_BASIC_AUTH` | `username:password`, if the endpoint is behind HTTP Basic auth (e.g. Caddy). Replaces the Bearer key |
| `LLM_PROXY_TOKEN` | Token for a proxy that reads it from the URL (`?token=...`), such as Vast.ai's. The Bearer key still goes to vLLM |
| `LLM_MODEL` | e.g. `openai/gpt-oss-120b` |
| `LLM_JSON_MODE` | `json_schema` (default), `json_object` or `none` if the provider rejects schemas |
| `LLM_REASONING_EFFORT` | `low` / `medium` / `high`; empty to not send it |
| `STEPS_PER_CHUNK` | Steps per LLM call (default 20) |
| `SERVICE_API_KEY` | If set, both services require `Authorization: Bearer <key>` |
| `TTS_DEFAULT_VOICE` | Default voice (default `af_heart`) |
| `TTS_THREADS` | CPU threads for TTS |

## Current LLM server: Vast.ai

gpt-oss-120b runs on a rented Vast.ai GPU instance (65k context, tool calling on).

There are two separate locks on it:

1. **Vast's Caddy proxy** (public port → internal 8000) needs the instance's `OPEN_BUTTON_TOKEN`.
2. **vLLM** (internal `127.0.0.1:18000`) needs its own `--api-key`.

Both would normally read the same `Authorization` header. The proxy also accepts its token as a
URL parameter, so each lock gets its own credential:

```
LLM_BASE_URL=http://<instance-ip>:<public-port>/v1
LLM_API_KEY=<vLLM --api-key>              # sent as Authorization: Bearer
LLM_PROXY_TOKEN=<OPEN_BUTTON_TOKEN>       # sent as ?token=
```

No change on the server is needed. Measured: a 6-step guide in about 5 seconds.

If the instance is recreated, the IP, port and both tokens change: update `.env`.

## Security notes

- `OPEN_BUTTON_TOKEN` also opens the instance's Jupyter and root terminal. Keep it only in `.env`,
  never in frontend code, and rotate it (or recreate the instance) before production.

- Set `SERVICE_API_KEY` before exposing ports 8100/8200 beyond localhost.
- Use HTTPS for a remote LLM endpoint. Over plain `http://`, the key or password and all prompts
  travel unencrypted.
