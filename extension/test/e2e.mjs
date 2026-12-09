// End-to-end: load the extension in real Chrome, record a workflow on a local test page,
// check the stored steps, then generate guide text on the review page.
//
//   npm run test:e2e
// Needs the AI service on AI_URL (default http://localhost:8100) for the generation part;
// set SKIP_AI=1 to only test recording. CHROME_PATH overrides the browser binary.

import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import puppeteer from "puppeteer";

const CHROME = process.env.CHROME_PATH ?? "/usr/bin/google-chrome";
const SKIP_AI = process.env.SKIP_AI === "1";
const SHOT_DIR = process.env.SHOT_DIR ?? "/tmp";
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const PAGE1 = `<!doctype html><html><head><title>Profile | Acme Test</title></head><body>
<nav aria-label="Breadcrumb"><ol><li>Settings</li><li>Profile</li></ol></nav>
<section><h2>Profile</h2>
  <button id="edit">Edit profile</button>
  <p><label for="email">Work email</label> <input id="email" type="email"></p>
  <p><label for="pw">Current password</label> <input id="pw" type="password"></p>
  <p><label for="role">Role</label> <select id="role"><option>Viewer</option><option>Admin</option></select></p>
  <button id="icon"><svg width="16" height="16"><circle cx="8" cy="8" r="6"/></svg></button>
  <a id="next" href="/page2">Continue to billing</a>
</section></body></html>`;
const PAGE2 = `<!doctype html><html><head><title>Billing | Acme Test</title></head><body>
<h1>Billing</h1><button id="finish">Save changes</button></body></html>`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  res.end(req.url === "/page2" ? PAGE2 : PAGE1);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  pipe: true,
  enableExtensions: true,
  args: ["--autoplay-policy=no-user-gesture-required", "--window-size=1280,900"],
  defaultViewport: { width: 1280, height: 800 },
});

let failed = false;
try {
  const extId = await browser.installExtension(path.resolve("dist"));
  const swTarget = await browser.waitForTarget(
    (t) => t.type() === "service_worker" && t.url().startsWith(`chrome-extension://${extId}/`),
  );
  const sw = await swTarget.worker();

  const page = await browser.newPage();
  await page.goto(`${base}/`);
  await page.bringToFront();
  await sw.evaluate(() => globalThis.__guideTest.startRecording());
  await pause(900);

  // --- the workflow --------------------------------------------------------
  await page.click("#edit");
  await pause(700);
  await page.click("#email");
  await page.type("#email", "me@corp.com");
  await page.click("#pw"); // blurs email -> "input" step for email
  await pause(700);
  await page.type("#pw", "hunter2");
  await page.keyboard.press("Enter"); // flush password input, then keypress
  await pause(1300);
  await page.focus("#role"); // password already recorded: must not duplicate
  await page.keyboard.press("ArrowDown"); // trusted change on <select>
  await pause(700);
  await page.click("#icon");
  await pause(700);
  await Promise.all([page.waitForNavigation(), page.click("#next")]);
  await pause(1200); // content script re-injected on load
  await page.click("#finish");
  await pause(900);

  const stored = await sw.evaluate(async () => {
    await globalThis.__guideTest.stopRecording(true); // opens review.html
    return chrome.storage.local.get(null);
  });
  const steps = stored.stepIds.map((id) => stored[`step:${id}`]);
  const summary = steps.map((s) => `${s.action}:${s.element.label ?? s.element.text ?? s.page_title ?? ""}`);
  console.log("recorded:", summary);

  assert.deepEqual(
    steps.map((s) => s.action),
    ["navigate", "click", "input", "input", "keypress", "select", "click", "click", "click"],
  );
  assert.equal(steps[1].element.text, "Edit profile");
  assert.equal(steps[1].element.nearby_text, "Profile");
  assert.deepEqual(steps[1].element.breadcrumb, ["Settings", "Profile"]);
  assert.equal(steps[2].element.label, "Work email");
  assert.equal(steps[3].element.input_type, "password");
  assert.equal(steps[5].value, "Admin");
  assert.equal(steps[7].element.text, "Continue to billing");
  assert.equal(steps[8].page_title, "Billing | Acme Test");
  assert.deepEqual(steps.map((s) => s.index), [0, 1, 2, 3, 4, 5, 6, 7, 8]);

  const blob = JSON.stringify(stored);
  assert.ok(!blob.includes("me@corp.com") && !blob.includes("hunter2"), "typed text must never be stored");
  const withShot = steps.filter((s) => s.screenshot?.startsWith("data:image/jpeg")).length;
  console.log(`screenshots: ${withShot}/${steps.length}`);
  assert.ok(withShot >= steps.length - 1, "almost every step should have a screenshot");
  assert.ok(steps[1].highlight.width > 0 && steps[1].highlight.viewport_width === 1280);
  console.log("✔ recording");

  // --- review page -------------------------------------------------------------
  const reviewTarget = await browser.waitForTarget((t) => t.url().endsWith("/review.html"));
  const review = await reviewTarget.page();
  await review.setViewport({ width: 1100, height: 900 });
  await review.waitForSelector(".card");
  assert.equal(await review.$$eval(".card:not(.meta)", (c) => c.length), 9);
  console.log("✔ review page shows 9 steps");

  if (!SKIP_AI) {
    await review.click("button.primary");
    await review.waitForFunction(
      () => !document.querySelector("button.primary")?.textContent?.includes("Generating"),
      { timeout: 180_000 },
    );
    const status = await review.$eval("#status", (e) => e.textContent);
    const title = await review.$eval(".guide-title", (e) => e.value);
    const stepTitles = await review.$$eval(".card:not(.meta) input", (els) => els.map((e) => e.value));
    const tags = await review.$$eval(".tag", (els) => els.map((e) => e.textContent));
    console.log("status:", status);
    console.log("guide:", title);
    stepTitles.forEach((t, i) => console.log(`  ${i + 1}. ${t}`));
    assert.ok(!status.includes("AI service:"), status);
    assert.notEqual(title, "Untitled guide");
    assert.equal(stepTitles.length, 9);
    assert.ok(tags.includes("check: unlabeled element"), "icon-only button should be flagged");
    console.log("✔ AI generation");
  }
  await review.screenshot({ path: `${SHOT_DIR}/review-page.png`, fullPage: true });
  console.log(`review screenshot: ${SHOT_DIR}/review-page.png`);
} catch (e) {
  failed = true;
  console.error("✘", e);
} finally {
  await browser.close();
  server.close();
}
process.exit(failed ? 1 : 0);
