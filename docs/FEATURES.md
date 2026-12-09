# Features

The product records a workflow in the browser and uses AI to turn it into a step-by-step how-to
video and a written guide, with voiceover.

Status: ✅ built · 🟡 in progress · ⬜ not started

## Phase 1: MVP (the core loop) ✅

The whole loop works end to end: record in Chrome → upload → edit in the web app → render a
narrated MP4 → share. Tested with real Chrome, gpt-oss-120b, Kokoro, Postgres and S3 storage.

### 1. Capture (Chrome extension) ✅ (`extension/`)
- ✅ Step recording: clicks, typing, dropdowns, Enter, typed navigations, with DOM details.
- ✅ Screenshot per step with highlight position; password/card fields blurred.
- ✅ Record a tab, window or the full screen (browser picker), with optional microphone and webcam.
  Step timestamps line up with the video.
- ✅ Pause, resume and discard. Paused time is cut from both the video and the step timeline.
- ✅ Record inside iframes, including cross-origin ones (highlight positions are mapped to the page).
- ✅ Upload to the workspace when you press Stop (needs an extension token from the web app's Settings).
- ✅ Local review page: generate text with AI, edit, play voiceover, export JSON (works without the web app).

The DOM details matter most: they decide how good the AI step text is. See the input format in
[AI_SERVER.md](AI_SERVER.md#input-format-what-the-extension-must-send).

### 2. AI step generation ✅ (`services/ai`)
- Split the recording into steps using click and navigation events.
- Write a title, a description and a voiceover sentence for each step with gpt-oss-120b.
- Write the guide title, summary and intro/outro narration.
- Template text when the LLM fails, so a guide is always produced.
- Mark steps that have no readable label (`needs_vision`) for a vision model later.
- Remove private data (typed text, passwords, URL tokens, emails) before the LLM sees anything.

### 3. AI voiceover ✅ (`services/tts`)
- Turn narration text into speech with Kokoro-82M (16 voices, 7 languages).
- Return the clip length so each step's video segment can match its narration.

### 4. Editor ✅ (`web/`, `/guides/:id`)
- ✅ Step list: reorder (drag and drop or arrows), delete, merge, split.
- ✅ Edit step text with autosave; rewrite one step with AI; preview its voiceover.
- ✅ Annotations per step: highlight box, arrow, click ripple, zoom onto the clicked element.
- ✅ Trim: step length for screenshot steps, start/end for screen-recording steps.
- ✅ Intro and outro slides, brand colour, voice, language, and voice source
  (AI voice, your recorded microphone, or none).

### 5. Rendering and export ✅ (`services/worker`, `web/`)
- ✅ MP4 rendered on the server with FFmpeg (1080p, H.264 + AAC), with chapters and a thumbnail.
  Uses the screen recording when there is one, screenshots otherwise; webcam bubble optional.
- ✅ Export the written guide as a web page (single HTML file), PDF or Markdown (zip with images).
- ✅ GIF for each step.

### 6. Sharing ✅
- ✅ Private (workspace members) or public share links with a hosted player and chapters.
- ✅ Embed code (iframe) for docs, Notion and help centers.
- ✅ View counts (one view per viewer per day).

### 7. Accounts and storage ✅
- ✅ Sign-in with email and password. Google sign-in is built in and turns on when
  `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` are set (not yet tried with real Google credentials).
- ✅ Workspaces (one per user for now) and folders.
- ✅ Storage over the S3 API: SeaweedFS locally, Cloudflare R2 in production by setting the `S3_*`
  variables (R2 itself not yet tried).

## Phase 2: Making it competitive ⬜

- **Branding:** logo, colors, fonts, intro/outro templates, a brand kit per workspace.
- **Translation:** one click to translate text and voiceover into other languages.
- **Team collaboration:** roles (owner, editor, viewer), comments, shared libraries.
- **Analytics:** watch time, drop-off by step, who watched.
- **Integrations:** Slack, Notion, Confluence, Zendesk, Intercom, Jira, Google Drive.
- **Search:** full-text search across all guides.
- **Versioning:** re-record one step when the app's UI changes, without redoing the guide.
- **Desktop app:** record outside the browser (Electron or Tauri).
- **Vision model:** describe `needs_vision` steps from their screenshot (Qwen-VL).
- **Premium voices:** Chatterbox TTS for more expressive voices and more languages.

## Phase 3: Ways to stand out ⬜

- **In-app guidance:** play a guide as an interactive walkthrough on top of the real app.
- **Interactive demos:** click-through HTML demos built from the captured DOM.
- **AI Q&A:** a chatbot over the guide library ("How do I reset a password?" returns the right guide and step).
- **AI avatar presenter.**
- **Auto-updating guides:** detect UI changes and flag steps that are out of date.
- **Enterprise:** SSO/SAML, audit log, data residency, SOC 2, automatic PII redaction.
