// End-to-end for the Phase 1 capture features, in real Chrome:
//   iframes (cross-origin), pause/resume, discard, screen + mic + webcam video (fake devices),
//   and auto-upload to the web workspace.
//
//   npm run build && node test/e2e-phase1.mjs
// Needs the web app on WEB_URL (default http://localhost:3100) for the upload part; SKIP_UPLOAD=1 skips it.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import path from "node:path";
import puppeteer from "puppeteer";

const CHROME = process.env.CHROME_PATH ?? "/usr/bin/google-chrome";
const WEB = process.env.WEB_URL ?? "http://localhost:3100";
const SKIP_UPLOAD = process.env.SKIP_UPLOAD === "1";
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// The iframe is served from a different origin (localhost vs 127.0.0.1) to prove cross-origin works.
const server = http.createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  const port = server.address().port;
  if (req.url === "/frame") {
    res.end(`<!doctype html><title>Inner</title><body style="margin:0">
      <div style="height:40px"></div><button id="inner" style="margin-left:30px">Approve invoice</button></body>`);
  } else {
    res.end(`<!doctype html><html><head><title>Invoices | Acme</title></head><body style="margin:0">
      <h1 style="height:60px;margin:0">Invoices</h1>
      <button id="outer">New invoice</button>
      <iframe id="f" src="http://localhost:${port}/frame" style="position:absolute;left:200px;top:150px;width:500px;height:300px;border:5px solid #333"></iframe>
      </body></html>`);
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const site = `http://127.0.0.1:${server.address().port}`;

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  pipe: true,
  enableExtensions: true,
  args: [
    "--window-size=1280,900",
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    "--auto-select-desktop-capture-source=Entire screen",
    "--auto-accept-this-tab-capture",
    "--enable-usermedia-screen-capturing",
    "--autoplay-policy=no-user-gesture-required",
  ],
  defaultViewport: { width: 1280, height: 800 },
});

async function storedSteps(sw) {
  return sw.evaluate(async () => {
    const s = await chrome.storage.local.get(null);
    return (s.stepIds ?? []).map((id) => s[`step:${id}`]);
  });
}

let failed = false;
try {
  const extId = await browser.installExtension(path.resolve("dist"));
  const sw = await (
    await browser.waitForTarget((t) => t.type() === "service_worker" && t.url().startsWith(`chrome-extension://${extId}/`))
  ).worker();

  // ---- 1. iframes + pause/resume (no video) -------------------------------------
  const page = await browser.newPage();
  await page.goto(`${site}/`);
  await page.bringToFront();
  await sw.evaluate(() => globalThis.__guideTest.startRecording({ video: false, mic: false, camera: false }));
  await pause(900);

  await page.click("#outer");
  await pause(700);
  const frame = await (await page.$("#f")).contentFrame();
  await frame.waitForSelector("#inner");
  await frame.click("#inner");
  await pause(900);

  await sw.evaluate(() => globalThis.__guideTest.pauseRecording());
  await pause(300);
  await page.click("#outer"); // must not be recorded
  await pause(1500);
  await sw.evaluate(() => globalThis.__guideTest.resumeRecording());
  await pause(300);
  await page.click("#outer");
  await pause(900);

  let steps = await storedSteps(sw);
  console.log("recorded:", steps.map((s) => `${s.action}:${s.element.text ?? s.page_title} @${s.timestamp_ms}`));
  assert.deepEqual(steps.map((s) => s.action), ["navigate", "click", "click", "click"]);
  const inner = steps[2];
  assert.equal(inner.element.text, "Approve invoice");
  assert.equal(inner.url, `${site}/`, "iframe step should carry the top page URL");
  assert.equal(inner.page_title, "Invoices | Acme");
  // iframe at (200,150) + 5px border; button at (30,40) inside it.
  assert.ok(Math.abs(inner.highlight.x - 235) <= 2, `x=${inner.highlight.x}`);
  assert.ok(Math.abs(inner.highlight.y - 195) <= 2, `y=${inner.highlight.y}`);
  assert.equal(inner.highlight.viewport_width, 1280);
  assert.ok(inner.screenshot?.startsWith("data:image/jpeg"), "iframe step has a screenshot");
  // The 1.5 s pause is not on the timeline.
  assert.ok(steps[3].timestamp_ms - steps[2].timestamp_ms < 1500, "paused time excluded from timestamps");
  console.log("✔ iframe offset + pause/resume");

  // ---- 2. discard -----------------------------------------------------------------
  const afterDiscard = await sw.evaluate(() => globalThis.__guideTest.discardRecording());
  assert.equal(afterDiscard.recording, false);
  assert.equal(afterDiscard.stepCount, 0);
  console.log("✔ discard");

  // ---- 3. screen video + mic + webcam, then auto-upload ---------------------------
  let token = "";
  if (!SKIP_UPLOAD) {
    const email = `e2e-${randomUUID().slice(0, 8)}@example.com`;
    const signup = await fetch(`${WEB}/api/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: "correct horse battery", name: "E2E" }),
    });
    assert.equal(signup.status, 201, await signup.clone().text());
    const cookie = signup.headers.get("set-cookie").split(";")[0];
    const t = await fetch(`${WEB}/api/tokens`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ name: "e2e" }),
    });
    token = (await t.json()).token;
    assert.ok(token?.startsWith("gt_"));
    await sw.evaluate(
      (url, tok) => chrome.storage.local.set({ settings: { workspaceUrl: url, workspaceToken: tok } }),
      WEB,
      token,
    );
  }

  await page.bringToFront();
  await sw.evaluate(() => globalThis.__guideTest.startRecording({ video: true, mic: true, camera: true }));
  const recTarget = await browser.waitForTarget((t) => t.url().includes("/recorder.html"));
  const rec = await recTarget.page();
  await rec.waitForSelector("button.primary");
  await rec.click("button.primary"); // user gesture for getDisplayMedia
  await rec.waitForFunction(() => document.body.textContent.includes("Recording"), { timeout: 15_000, polling: 200 }).catch(async () => {
    throw new Error(`recorder did not start: ${await rec.evaluate(() => document.body.textContent)}`);
  });
  await pause(1200);
  await page.bringToFront();
  await page.click("#outer");
  await pause(1200);
  await frame.click("#inner");
  await pause(1500);

  await sw.evaluate(() => globalThis.__guideTest.stopRecording(true));
  const video = await sw.evaluate(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open("guide-recorder", 1);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const get = (store, fn) =>
      new Promise((res) => {
        const req = fn(db.transaction(store).objectStore(store));
        req.onsuccess = () => res(req.result);
      });
    const chunks = await get("chunks", (s) => s.getAll());
    const meta = await get("meta", (s) => s.get("meta"));
    const size = (k) => chunks.filter((c) => c.stream === k).reduce((n, c) => n + c.data.size, 0);
    return { meta, screen: size("screen"), camera: size("camera") };
  });
  console.log("video:", video);
  assert.ok(video.screen > 10_000, "screen video recorded");
  assert.ok(video.camera > 1_000, "webcam video recorded");
  assert.equal(video.meta.hasAudio, true);
  steps = await storedSteps(sw);
  assert.deepEqual(steps.map((s) => s.action), ["navigate", "click", "click"]);
  assert.ok(steps[0].timestamp_ms < 500, "timeline starts when the video starts");
  console.log("✔ screen + mic + webcam recording");

  if (!SKIP_UPLOAD) {
    // Stop opens review.html?upload=1, which uploads and then goes to the editor.
    const editor = await browser
      // Chrome here isn't signed in to the web app, so the editor sends it to /login?next=/guides/<id>.
      .waitForTarget((t) => decodeURIComponent(t.url()).includes("/guides/") && t.url().startsWith(WEB), { timeout: 60_000 })
      .catch(async (e) => {
        const review = await (await browser.waitForTarget((t) => t.url().includes("/review.html"))).page();
        throw new Error(`no redirect to editor; review status: ${await review.$eval("#status", (el) => el.textContent)}`, { cause: e });
      });
    const guideId = decodeURIComponent(editor.url()).split("/guides/")[1].split(/[?#&]/)[0];
    console.log("editor tab:", editor.url());
    const g = await (await fetch(`${WEB}/api/guides/${guideId}`, { headers: { authorization: `Bearer ${token}` } })).json();
    console.log(`uploaded guide ${guideId}: ${g.steps.length} steps, recording=${g.has_recording}, camera=${g.has_camera}, audio=${g.recording_has_audio}, audio_source=${g.audio_source}`);
    assert.equal(g.steps.length, 3);
    assert.equal(g.has_recording, true);
    assert.equal(g.has_camera, true);
    assert.equal(g.recording_has_audio, true);
    assert.equal(g.audio_source, "mic");
    assert.ok(g.steps.every((s) => s.screenshot_url), "screenshots uploaded");
    console.log("✔ auto-upload to workspace");
    process.env.E2E_GUIDE_ID = guideId;
    console.log(`GUIDE_ID=${guideId}`);
  }
} catch (e) {
  failed = true;
  console.error("✘", e);
} finally {
  await browser.close();
  server.close();
}
process.exit(failed ? 1 : 0);
