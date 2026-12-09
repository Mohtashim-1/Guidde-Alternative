// Checks one-click connect: a signed-in user clicks "Connect" in the popup and the extension
// receives a workspace token from the /extension/connect page. Usage: node test/connect.mjs
import { randomUUID } from "node:crypto";
import path from "node:path";
import puppeteer from "puppeteer";

const WEB = process.env.WEB_URL ?? "http://localhost:3100";
const signup = await fetch(`${WEB}/api/auth/signup`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email: `c-${randomUUID().slice(0, 6)}@example.test`, password: randomUUID(), name: "Connect Test" }),
});
const [name, value] = signup.headers.get("set-cookie").split(";")[0].split("=");

const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true, pipe: true, enableExtensions: true });
let ok = false;
try {
  const extId = await browser.installExtension(path.resolve("dist"));
  const sw = await (await browser.waitForTarget((t) => t.type() === "service_worker" && t.url().includes(extId))).worker();
  await browser.setCookie({ name, value, url: WEB });
  await sw.evaluate((url) => chrome.storage.local.set({ settings: { workspaceUrl: url, workspaceToken: "", appName: "" } }), WEB);
  const before = await sw.evaluate(() => globalThis.__guideTest.status?.() ?? null);
  console.log("connected before:", before?.connected);
  await sw.evaluate(() => globalThis.__guideTest.connectWorkspace());
  for (let i = 0; i < 40 && !ok; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const { settings } = await sw.evaluate(() => chrome.storage.local.get("settings"));
    ok = typeof settings?.workspaceToken === "string" && settings.workspaceToken.startsWith("gt_");
  }
  console.log(ok ? "✔ extension received a workspace token" : "✘ no token received");
} finally {
  await browser.close();
}
process.exit(ok ? 0 : 1);
