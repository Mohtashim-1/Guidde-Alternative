// Integration tests against a running app (npm run build && npm start), with Postgres, S3 and
// the AI/TTS services up. Run: BASE_URL=http://localhost:3100 npm test
// SKIP_AI=1 skips the call to the AI service.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import sharp from "sharp";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const SKIP_AI = process.env.SKIP_AI === "1";

class Client {
  cookie = "";
  bearer = "";
  async req(path, { method = "GET", json, form, headers = {} } = {}) {
    const h = { ...headers };
    if (this.cookie) h.cookie = this.cookie;
    if (this.bearer) h.authorization = `Bearer ${this.bearer}`;
    let body;
    if (json !== undefined) {
      h["content-type"] = "application/json";
      body = JSON.stringify(json);
    } else if (form) body = form;
    const r = await fetch(BASE + path, { method, headers: h, body, redirect: "manual" });
    const set = r.headers.get("set-cookie");
    if (set?.startsWith("gs=")) this.cookie = set.split(";")[0];
    return r;
  }
  async json(path, opts) {
    const r = await this.req(path, opts);
    const data = await r.json().catch(() => null);
    return { status: r.status, data };
  }
}

const shot = (label, w = 1280, h = 800) =>
  sharp({ create: { width: w, height: h, channels: 3, background: "#f4f6f8" } })
    .composite([{ input: Buffer.from(`<svg width="${w}" height="${h}"><rect x="100" y="120" width="160" height="44" rx="6" fill="#1f6feb"/><text x="115" y="150" font-size="20" fill="#fff">${label}</text></svg>`) }])
    .jpeg()
    .toBuffer();

const email = `test-${randomUUID().slice(0, 8)}@example.com`;
const user = new Client();
let token = "";
let guideId = "";
let guide;

describe("guides API", () => {
  before(async () => {
    const r = await user.json("/api/auth/signup", { method: "POST", json: { email, password: "correct horse battery", name: "Test User" } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
  });

  after(async () => {
    if (guideId) await user.req(`/api/guides/${guideId}`, { method: "DELETE" });
  });

  test("auth: duplicate signup, wrong password, protected routes", async () => {
    const dup = await new Client().json("/api/auth/signup", { method: "POST", json: { email, password: "another password" } });
    assert.equal(dup.status, 409);
    const bad = await new Client().json("/api/auth/login", { method: "POST", json: { email, password: "wrong password" } });
    assert.equal(bad.status, 401);
    const good = new Client();
    assert.equal((await good.json("/api/auth/login", { method: "POST", json: { email, password: "correct horse battery" } })).status, 200);
    assert.equal((await good.json("/api/me")).status, 200);
    assert.equal((await new Client().json("/api/guides")).status, 401);
    const short = await new Client().json("/api/auth/signup", { method: "POST", json: { email: "x@example.com", password: "short" } });
    assert.equal(short.status, 422);
  });

  test("tokens: create, extension can use, token can't mint tokens", async () => {
    const r = await user.json("/api/tokens", { method: "POST", json: { name: "test ext" } });
    assert.equal(r.status, 201);
    assert.match(r.data.token, /^gt_/);
    token = r.data.token;
    const ext = new Client();
    ext.bearer = token;
    assert.equal((await ext.json("/api/me")).data.user.email, email);
    assert.equal((await ext.json("/api/tokens", { method: "POST", json: { name: "x" } })).status, 403);
    const bogus = new Client();
    bogus.bearer = "gt_nope";
    assert.equal((await bogus.json("/api/me")).status, 401);
  });

  test("CSRF: cookie writes from another origin are refused", async () => {
    const r = await user.json("/api/folders", { method: "POST", json: { name: "evil" }, headers: { origin: "https://evil.example" } });
    assert.equal(r.status, 403);
  });

  test("upload from the extension (multipart, token auth)", async () => {
    const steps = [
      { client_id: "a", action: "navigate", url: "https://app.acme.com/settings?token=secret", page_title: "Settings | Acme" },
      { client_id: "b", action: "click", element: { tag: "button", text: "Edit profile" }, timestamp_ms: 1200,
        highlight: { x: 100, y: 120, width: 160, height: 44, viewport_width: 1280, viewport_height: 800 } },
      { client_id: "c", action: "input", element: { tag: "input", label: "Work email", input_type: "email" }, value: "", timestamp_ms: 2500,
        highlight: { x: 100, y: 220, width: 300, height: 36, viewport_width: 1280, viewport_height: 800 } },
      { client_id: "d", action: "click", element: { tag: "button", text: "Save changes" }, timestamp_ms: 4000,
        highlight: { x: 100, y: 320, width: 140, height: 40, viewport_width: 1280, viewport_height: 800 } },
    ];
    const form = new FormData();
    form.set("guide", JSON.stringify({ title: "Recorded guide", app_name: "Acme", steps }));
    for (const s of steps) form.set(`screenshot:${s.client_id}`, new Blob([await shot(s.client_id)], { type: "image/jpeg" }), `${s.client_id}.jpg`);
    const ext = new Client();
    ext.bearer = token;
    const r = await ext.json("/api/guides", { method: "POST", form });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    guideId = r.data.id;
    assert.match(r.data.url, new RegExp(`/guides/${guideId}$`));

    // Fake image rejected.
    const bad = new FormData();
    bad.set("guide", JSON.stringify({ steps: [steps[0]] }));
    bad.set("screenshot:a", new Blob([Buffer.from("<script>")], { type: "image/jpeg" }));
    assert.equal((await ext.json("/api/guides", { method: "POST", form: bad })).status, 415);
  });

  test("guide JSON has presigned media URLs that work", async () => {
    const r = await user.json(`/api/guides/${guideId}`);
    assert.equal(r.status, 200);
    guide = r.data;
    assert.equal(guide.steps.length, 4);
    assert.deepEqual(guide.steps.map((s) => s.position), [0, 1, 2, 3]);
    const img = await fetch(guide.steps[1].screenshot_url);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get("content-type"), "image/jpeg");
    // Another user can't see it.
    const other = new Client();
    await other.json("/api/auth/signup", { method: "POST", json: { email: `o-${email}`, password: "other password!" } });
    assert.equal((await other.json(`/api/guides/${guideId}`)).status, 404);
  });

  test("edit guide and steps", async () => {
    const p = await user.json(`/api/guides/${guideId}`, { method: "PATCH", json: { title: "How to edit your profile", intro_slide: false, brand_color: "#ff0066" } });
    assert.equal(p.status, 200);
    assert.equal(p.data.title, "How to edit your profile");
    assert.equal((await user.json(`/api/guides/${guideId}`, { method: "PATCH", json: { brand_color: "red" } })).status, 422);
    assert.equal((await user.json(`/api/guides/${guideId}`, { method: "PATCH", json: { workspace_id: randomUUID() } })).status, 422);

    const sid = guide.steps[1].id;
    const s = await user.json(`/api/guides/${guideId}/steps/${sid}`, {
      method: "PATCH",
      json: { title: "Click **Edit profile**", narration: "Click Edit profile.", annotations: { box: true, arrow: true, ripple: false, zoom: true }, duration_ms: 3000 },
    });
    assert.equal(s.status, 200);
    assert.equal(s.data.annotations.arrow, true);
    assert.equal(s.data.duration_ms, 3000);
  });

  test("reorder, split, merge, delete keep positions consistent", async () => {
    const ids = guide.steps.map((s) => s.id);
    const swapped = [ids[0], ids[2], ids[1], ids[3]];
    let r = await user.json(`/api/guides/${guideId}/steps/reorder`, { method: "POST", json: { step_ids: swapped } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.steps.map((s) => s.id), swapped);
    assert.equal((await user.json(`/api/guides/${guideId}/steps/reorder`, { method: "POST", json: { step_ids: ids.slice(1) } })).status, 422);

    r = await user.json(`/api/guides/${guideId}/steps/${ids[1]}/split`, { method: "POST" });
    assert.equal(r.data.steps.length, 5);
    const at = r.data.steps.findIndex((s) => s.id === ids[1]);
    assert.equal(r.data.steps[at + 1].title, "");
    assert.ok(r.data.steps[at + 1].screenshot_url, "split copy keeps the screenshot");
    const copyId = r.data.steps[at + 1].id;

    r = await user.json(`/api/guides/${guideId}/steps/${ids[1]}/merge`, { method: "POST" });
    assert.equal(r.data.steps.length, 4);
    assert.ok(!r.data.steps.some((s) => s.id === copyId));
    assert.equal(r.data.steps.find((s) => s.id === ids[1]).title, "Click **Edit profile**");

    await user.req(`/api/guides/${guideId}/steps/${ids[3]}`, { method: "DELETE" });
    r = await user.json(`/api/guides/${guideId}`);
    assert.deepEqual(r.data.steps.map((s) => s.position), [0, 1, 2]);
    guide = r.data;
  });

  test("AI writes step text and guide title", { skip: SKIP_AI }, async () => {
    const r = await user.json(`/api/guides/${guideId}/generate`, { method: "POST", json: {} });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.ok(r.data.guide.steps.every((s) => s.title && s.narration), "every step has text");
    assert.notEqual(r.data.guide.title, "How to edit your profile");
    console.log("    AI title:", r.data.guide.title, "| steps:", r.data.guide.steps.map((s) => s.title).join(" / "));
    // Single-step rewrite only touches that step.
    const before = r.data.guide;
    const one = await user.json(`/api/guides/${guideId}/generate`, { method: "POST", json: { step_ids: [before.steps[1].id] } });
    assert.equal(one.status, 200);
    assert.equal(one.data.guide.title, before.title);
    guide = one.data.guide;
  });

  test("voiceover preview returns WAV", async () => {
    const r = await user.req("/api/tts", { method: "POST", json: { text: "Click Save changes.", voice: "af_heart" } });
    assert.equal(r.status, 200);
    const b = Buffer.from(await r.arrayBuffer());
    assert.equal(b.subarray(0, 4).toString(), "RIFF");
  });

  test("exports: Markdown zip, HTML, PDF", async () => {
    const md = await user.req(`/api/guides/${guideId}/export?format=md`);
    assert.equal(md.status, 200);
    const zip = Buffer.from(await md.arrayBuffer());
    assert.equal(zip.subarray(0, 2).toString(), "PK");
    const html = await user.req(`/api/guides/${guideId}/export?format=html`);
    const text = await html.text();
    assert.match(text, /<img alt="Step 1" src="data:image\/jpeg;base64,/);
    assert.ok(!/<script/i.test(text));
    const pdf = await user.req(`/api/guides/${guideId}/export?format=pdf`);
    const pb = Buffer.from(await pdf.arrayBuffer());
    assert.equal(pb.subarray(0, 5).toString(), "%PDF-");
    console.log(`    sizes: zip ${zip.length}B, html ${text.length}B, pdf ${pb.length}B`);
  });

  test("sharing: private hidden, public visible, views counted once", async () => {
    const slug = guide.share_url.split("/s/")[1];
    const anon = new Client();
    assert.equal((await anon.req(`/s/${slug}`)).status, 404);
    assert.equal((await user.req(`/s/${slug}`)).status, 200, "members can open private guides");
    await user.json(`/api/guides/${guideId}`, { method: "PATCH", json: { visibility: "public" } });
    const page = await anon.req(`/s/${slug}`);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("x-frame-options"), "DENY");
    const embed = await anon.req(`/embed/${slug}`);
    assert.equal(embed.status, 200);
    assert.equal(embed.headers.get("x-frame-options"), null);
    assert.match(embed.headers.get("content-security-policy") ?? "", /frame-ancestors \*/);
    const v1 = await anon.json(`/api/s/${slug}/view`, { method: "POST", headers: { "user-agent": "viewer-a" } });
    const v2 = await anon.json(`/api/s/${slug}/view`, { method: "POST", headers: { "user-agent": "viewer-a" } });
    const v3 = await anon.json(`/api/s/${slug}/view`, { method: "POST", headers: { "user-agent": "viewer-b" } });
    assert.deepEqual([v1.data.counted, v2.data.counted, v3.data.counted], [true, false, true]);
    assert.equal((await user.json(`/api/guides/${guideId}`)).data.view_count, 2);
  });

  test("folders: create, move guide, delete folder keeps guide", async () => {
    const f = await user.json("/api/folders", { method: "POST", json: { name: "Onboarding" } });
    assert.equal(f.status, 201);
    await user.json(`/api/guides/${guideId}`, { method: "PATCH", json: { folder_id: f.data.id } });
    assert.equal((await user.json(`/api/guides?folder=${f.data.id}`)).data.guides.length, 1);
    await user.req(`/api/folders/${f.data.id}`, { method: "DELETE" });
    assert.equal((await user.json(`/api/guides/${guideId}`)).data.folder_id, null);
  });

  test("render jobs are queued for the worker", async () => {
    const r = await user.json(`/api/guides/${guideId}/render`, { method: "POST", json: { kind: "video" } });
    assert.equal(r.status, 202);
    const s = await user.json(`/api/guides/${guideId}/render`);
    assert.ok(["queued", "rendering", "ready"].includes(s.data.render_status));
    assert.equal(s.data.jobs[0].kind, "video");
  });
});
