# Guide Recorder (Chrome extension)

Records a workflow as steps (action + DOM details + screenshot), optionally with screen video,
microphone and webcam, and uploads it to the web app. Without a web app it can still generate
guide text and voiceovers on its local review page.

## Install (developer mode)

```bash
cd extension
npm install
npm run build          # or: npm run watch
```

Then open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick `extension/dist`.
After code changes, run the build again and click the reload icon on the extension card.

## Connect to your workspace

In the web app open **Settings → Extension tokens** and create a token. In the extension's review
page (icon → **Open last recording**, or after any recording) open **Connect your workspace**, enter
the workspace URL (default `http://localhost:3100`) and the token, and click **Test connection**.

## Use

1. Click the extension icon. Optionally tick **Record screen video**, then **Microphone** and/or
   **Webcam bubble**. Click **Start recording**.
2. With video on, a small recorder window opens: click **Choose what to record** and pick a tab,
   window or screen. The window minimizes; keep it open while recording.
3. Click through the workflow. Each click, typed field, dropdown choice and Enter press becomes a step.
   The badge shows the step count (`II` while paused).
4. Icon → **Pause** / **Resume**, **Stop**, or **Discard recording**. Stopping the browser's
   "sharing" bar or closing the recorder window also stops.
5. When you stop, the review page opens. With a workspace connected it uploads straight away and
   opens the editor. Otherwise you can **Generate with AI**, edit, play voiceovers, **Upload to
   workspace** later, or **Export JSON**.

Without a workspace the review page calls the AI and TTS services directly. Their URLs are in its
**Settings** (defaults `http://localhost:8100` and `http://localhost:8200`).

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

Video is stored in the extension's IndexedDB in 1-second chunks until it's uploaded, so a crash
loses at most the last second. Starting a new recording replaces the previous one.

**Iframes:** steps inside iframes (also cross-origin) are recorded. Each frame passes the action to its
parent, which shifts the highlight by the iframe's position, so the box lands in the right place on
the screenshot. The step keeps the top page's URL and title.

## Limits

- Chrome allows about 2 screenshots per second, so very fast clicking delays later screenshots.
- Pages Chrome protects (`chrome://`, Chrome Web Store) can't be recorded.
- Screenshots are of the visible tab. If you record a different window or screen as video, the
  video shows that, while the steps still come from the browser tab you click in.

## Tests

```bash
npm test              # unit tests for DOM extraction (jsdom)
npm run test:e2e      # real Chrome: records a workflow, checks storage, generates via the AI service
SKIP_AI=1 npm run test:e2e   # recording only, no AI service needed
node test/e2e-phase1.mjs     # iframes, pause/resume, discard, video + mic + webcam, upload (web app on :3100)
SKIP_UPLOAD=1 node test/e2e-phase1.mjs   # without the web app
```

The e2e test uses `/usr/bin/google-chrome` (override with `CHROME_PATH`).
