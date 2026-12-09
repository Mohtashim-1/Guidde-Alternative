# Guide Recorder (Chrome extension)

Records a workflow as steps (action + DOM details + screenshot), then generates guide text
with the AI service and plays voiceovers with the TTS service.

## Install (developer mode)

```bash
cd extension
npm install
npm run build          # or: npm run watch
```

Then open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick `extension/dist`.
After code changes, run the build again and click the reload icon on the extension card.

The AI and TTS services must be running (`docker compose up -d` in the repo root). Their URLs
are in the review page's **Settings** (defaults `http://localhost:8100` and `http://localhost:8200`).

## Use

1. Click the extension icon → **Start recording**. A red badge counts steps.
2. Click through the workflow. Each click, typed field, dropdown choice and Enter press becomes a step.
3. Click the icon → **Stop recording**. The review page opens.
4. **Generate with AI** writes titles, descriptions and narration. Edit anything; it saves automatically.
5. **▶ Voiceover** plays a step's narration. **Export JSON** downloads everything for the render worker.

## What gets recorded

| Action | Recorded as | Notes |
|---|---|---|
| Click on a button, link, tab, menu item… | `click` | Clicks into text fields are skipped (the typing step covers them) |
| Typing in a field | `input` | Recorded when the field loses focus or Enter is pressed. **The typed text is never stored**, only that something was typed |
| Choosing in a `<select>` | `select` | Stores the chosen option's text |
| Enter in a text field | `keypress` | |
| Typing a URL / bookmark | `navigate` | Page changes caused by a click are not separate steps |

Each step stores: DOM details (text, aria-label, label, role, nearby heading, breadcrumb, selector),
the element's position for the highlight box, and a JPEG screenshot.

**Privacy:** password, card, CVV, SSN and OTP fields, and anything with `data-guide-private`, are
blurred during recording. Other typed text is not saved as text but **is visible in screenshots**,
as in any screen recorder.

## Limits (MVP)

- Screenshots only, no screen video yet.
- Chrome allows about 2 screenshots per second, so very fast clicking delays later screenshots.
- Elements inside iframes are not recorded yet.
- Pages Chrome protects (`chrome://`, Chrome Web Store) can't be recorded.

## Tests

```bash
npm test              # unit tests for DOM extraction (jsdom)
npm run test:e2e      # real Chrome: records a workflow, checks storage, generates via the AI service
SKIP_AI=1 npm run test:e2e   # recording only, no AI service needed
```

The e2e test uses `/usr/bin/google-chrome` (override with `CHROME_PATH`).
