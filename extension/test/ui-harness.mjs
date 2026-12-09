// Dev harness: records the demo app with the extension, uploads it to a fresh account on the web
// app, then screenshots the web pages. Usage: node test/ui-harness.mjs [outDir]
import { randomUUID } from "node:crypto";
import http from "node:http";
import path from "node:path";
import puppeteer from "puppeteer";
import { DEMO_PAGES } from "./demo-app.mjs";

const WEB = process.env.WEB_URL ?? "http://localhost:3100";
const OUT = process.argv[2] ?? "/tmp";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const server = http.createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  res.end(DEMO_PAGES[req.url] ?? DEMO_PAGES["/"]);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const site = `http://127.0.0.1:${server.address().port}`;

const email = `demo-${randomUUID().slice(0, 6)}@example.test`;
const password = randomUUID();
const signup = await fetch(`${WEB}/api/auth/signup`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email, password, name: "Demo User" }),
});
const cookie = signup.headers.get("set-cookie").split(";")[0];
const { token } = await (
  await fetch(`${WEB}/api/tokens`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ name: "harness" }) })
).json();

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome",
  headless: true,
  pipe: true,
  enableExtensions: true,
  args: ["--window-size=1440,900"],
  defaultViewport: { width: 1440, height: 860 },
});
try {
  const extId = await browser.installExtension(path.resolve("dist"));
  const sw = await (await browser.waitForTarget((t) => t.type() === "service_worker" && t.url().includes(extId))).worker();
  await sw.evaluate((url, tok) => chrome.storage.local.set({ settings: { workspaceUrl: url, workspaceToken: tok, appName: "Acme CRM" } }), WEB, token);

  const page = await browser.newPage();
  await page.goto(site);
  await page.bringToFront();
  await sw.evaluate(() => globalThis.__guideTest.startRecording({ video: false, mic: false, camera: false }));
  await wait(900);
  await page.click("#new"); await wait(800);
  await page.click("#name"); await page.type("#name", "Lena Park");
  await page.click("#email"); await wait(700); await page.type("#email", "lena@contoso.com");
  await page.focus("#stage"); await page.keyboard.press("ArrowDown"); await wait(800);
  await page.click("#save"); await wait(1000);
  await sw.evaluate(() => globalThis.__guideTest.stopRecording(true));

  const editorT = await browser.waitForTarget((t) => t.url().startsWith(WEB) && decodeURIComponent(t.url()).includes("/guides/"), { timeout: 90_000 });
  const guideId = decodeURIComponent(editorT.url()).split("/guides/")[1].split(/[?#&]/)[0];
  console.log("guide", guideId);

  const [name, value] = cookie.split("=");
  await browser.setCookie({ name, value, domain: "localhost", path: "/" });
  // make it shareable for the share-page screenshot
  await fetch(`${WEB}/api/guides/${guideId}`, { method: "PATCH", headers: { "content-type": "application/json", cookie, origin: WEB }, body: JSON.stringify({ visibility: "public" }) });
  const g = await (await fetch(`${WEB}/api/guides/${guideId}`, { headers: { cookie } })).json();

  const shots = [["dashboard", "/"], ["editor", `/guides/${guideId}`], ["settings", "/settings"], ["share", new URL(g.share_url).pathname], ["login", "/login"]];
  const ui = await browser.newPage();
  for (const [n, p] of shots) {
    if (n === "login") await browser.deleteMatchingCookies({ name, domain: "localhost" });
    await ui.goto(WEB + p, { waitUntil: "networkidle0" });
    await wait(600);
    await ui.screenshot({ path: `${OUT}/${n}.png`, fullPage: n !== "editor" });
    console.log("shot", `${OUT}/${n}.png`);
  }
  // extension pages
  const pop = await browser.newPage();
  await pop.setViewport({ width: 320, height: 520 });
  await pop.goto(`chrome-extension://${extId}/popup.html`);
  await wait(500);
  await pop.screenshot({ path: `${OUT}/popup.png` });
  const rev = await browser.newPage();
  await rev.goto(`chrome-extension://${extId}/review.html`);
  await wait(800);
  await rev.screenshot({ path: `${OUT}/review.png` });
  console.log("done");
} finally {
  await browser.close();
  server.close();
}
