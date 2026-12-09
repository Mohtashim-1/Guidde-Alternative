# Features

The product records a workflow in the browser and uses AI to turn it into a step-by-step how-to
video and a written guide, with voiceover.

Status: ✅ built · 🟡 in progress · ⬜ not started

## Phase 1: MVP (the core loop)

The hard and valuable part is items 1–3: capture, AI step generation and voiceover. A working
pipeline from extension to narrated MP4 is already a usable product.

### 1. Capture (Chrome extension) 🟡 (`extension/`)
- ✅ Step recording: clicks, typing, dropdowns, Enter, typed navigations, with DOM details.
- ✅ Screenshot per step with highlight position; password/card fields blurred.
- ✅ Review page: generate text with AI, edit, play voiceover, export JSON.
- ⬜ Record a tab, window or the full screen, with an optional webcam bubble and microphone.
- ⬜ Pause, resume and discard controls.
- ⬜ Record inside iframes.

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

### 4. Editor ⬜
- Step list: reorder, delete, merge, split.
- Edit step text, then regenerate the voiceover for that step.
- Annotations: highlight box, arrow, click ripple, zoom/pan onto the clicked element.
- Trim each step.
- Intro and outro slides.

### 5. Rendering and export ⬜
- Render MP4 on the server with FFmpeg (or Remotion for templates).
- Export the written guide as a web page, PDF or Markdown.
- GIF export for each step.

### 6. Sharing ⬜
- Public or private share links with a hosted player.
- Embed code (iframe) for docs, Notion and help centers.
- Basic view counts.

### 7. Accounts and storage ⬜
- Sign-in (email, Google).
- Workspaces and folders.
- Video and screenshot storage in Cloudflare R2.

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
