// Review page: see recorded steps, generate text with AI, edit, hear the voiceover, export.

import { checkWorkspace, generateGuide, speak, uploadGuide } from "./api";
import { deleteStep, getMeta, getSettings, getSteps, saveMeta, saveSettings, saveStep, saveSteps } from "./storage";
import type { GuideMeta, Settings, StoredStep } from "./types";
import { h, nodes } from "./ui";
import { getMeta as getVideoMeta, getVideo, type VideoMeta } from "./videoStore";

const app = document.getElementById("app")!;
let steps: StoredStep[] = [];
let meta: GuideMeta | null = null;
let settings: Settings;
let busy = false;
let statusText = "";
let statusError = false;
let audio: HTMLAudioElement | null = null;
let video: { meta: VideoMeta | null; screen: Blob | null; camera: Blob | null } = { meta: null, screen: null, camera: null };
let uploadedUrl = "";

function setStatus(text: string, error = false) {
  statusText = text;
  statusError = error;
  const el = document.getElementById("status");
  if (el) {
    el.textContent = text;
    el.className = error ? "status error" : "status";
  }
}

/** What was recorded, in plain words, before any AI text exists. */
function rawDescription(s: StoredStep): string {
  const e = s.element;
  const name = e.label ?? e.aria_label ?? e.text ?? e.title ?? e.placeholder ?? e.alt ?? e.name;
  if (s.action === "navigate") return `Opened ${s.page_title || s.url}`;
  const what = name ? `"${name}"` : `unlabeled ${e.tag ?? "element"}`;
  const extra = s.action === "select" && s.value ? ` → ${s.value}` : s.action === "keypress" ? ` (${s.key})` : "";
  return `${s.action} ${what}${extra}`;
}

function screenshotView(s: StoredStep): HTMLElement {
  if (!s.screenshot) return h("div", { class: "shot" }, h("div", { class: "noimg", text: "No screenshot for this step" }));
  const wrap = h("div", { class: "shot" }, h("img", { src: s.screenshot, alt: `Step ${s.index + 1} screenshot` }));
  const hl = s.highlight;
  if (hl && hl.width > 0 && hl.height > 0 && s.action !== "navigate") {
    const pad = 4;
    const box = h("div", { class: "box" });
    box.style.left = `${((hl.x - pad) / hl.viewport_width) * 100}%`;
    box.style.top = `${((hl.y - pad) / hl.viewport_height) * 100}%`;
    box.style.width = `${((hl.width + pad * 2) / hl.viewport_width) * 100}%`;
    box.style.height = `${((hl.height + pad * 2) / hl.viewport_height) * 100}%`;
    wrap.append(box);
  }
  return wrap;
}

function editable(
  labelText: string,
  value: string,
  onSave: (v: string) => void,
  multiline = false,
): HTMLElement {
  const props = { value, onchange: (e: Event) => onSave((e.target as HTMLInputElement).value) };
  return h("label", { text: labelText }, multiline ? h("textarea", props) : h("input", props));
}

async function play(text: string, btn: HTMLButtonElement) {
  if (!text.trim()) return setStatus("Nothing to read: this step has no narration yet.", true);
  audio?.pause();
  btn.disabled = true;
  const prev = btn.textContent;
  btn.textContent = "Loading…";
  try {
    const blob = await speak(settings, text);
    audio = new Audio(URL.createObjectURL(blob));
    await audio.play();
    setStatus("");
  } catch (e) {
    setStatus(`${(e as Error).message}. Is the TTS service running at ${settings.ttsUrl}?`, true);
  } finally {
    btn.disabled = false;
    btn.textContent = prev;
  }
}

function stepCard(s: StoredStep, pos: number): HTMLElement {
  const g = s.generated;
  const update = (patch: Partial<NonNullable<StoredStep["generated"]>>) => {
    s.generated = { title: "", description: "", narration: "", needs_vision: false, ...s.generated, ...patch };
    saveStep(s);
  };
  const voiceBtn = h("button", { text: "▶ Voiceover" }) as HTMLButtonElement;
  voiceBtn.addEventListener("click", () => play(s.generated?.narration ?? "", voiceBtn));

  return h(
    "div",
    { class: "card" },
    screenshotView(s),
    h(
      "div",
      { class: "body" },
      h(
        "div",
        { class: "row" },
        h("span", { class: "num", text: String(pos + 1) }),
        g?.needs_vision && h("span", { class: "tag", text: "check: unlabeled element" }),
        s.fallback && h("span", { class: "tag", text: "template text" }),
      ),
      h("div", { class: "raw", text: rawDescription(s) }),
      g
        ? h(
            "div",
            { class: "body", style: "padding:0" },
            editable("Title", g.title, (v) => update({ title: v })),
            editable("Description", g.description, (v) => update({ description: v }), true),
            editable("Narration", g.narration, (v) => update({ narration: v }), true),
          )
        : h("div", { class: "raw", text: "No text yet. Click “Generate with AI”." }),
      h(
        "div",
        { class: "row" },
        g && voiceBtn,
        h("button", {
          class: "danger",
          text: "Delete step",
          onclick: async () => {
            await deleteStep(s.id);
            steps = steps.filter((x) => x.id !== s.id);
            render();
          },
        }),
      ),
    ),
  );
}

function metaCard(m: GuideMeta): HTMLElement {
  const upd = (patch: Partial<GuideMeta>) => {
    meta = { ...m, ...patch };
    saveMeta(meta);
  };
  return h(
    "div",
    { class: "card meta" },
    editable("Summary", m.summary, (v) => upd({ summary: v }), true),
    editable("Intro narration", m.intro_narration, (v) => upd({ intro_narration: v }), true),
    editable("Outro narration", m.outro_narration, (v) => upd({ outro_narration: v }), true),
  );
}

function settingsPanel(): HTMLElement {
  const field = (key: keyof Settings, labelText: string, type = "text") =>
    h(
      "label",
      { text: labelText },
      h("input", {
        type,
        value: settings[key],
        onchange: async (e: Event) => {
          settings = { ...settings, [key]: (e.target as HTMLInputElement).value.trim() };
          await saveSettings(settings);
        },
      }),
    );
  return h(
    "details",
    { class: "settings" },
    h("summary", { text: "Settings" }),
    h(
      "div",
      { class: "grid" },
      field("appName", "App name (helps the AI, e.g. “Salesforce”)"),
      field("language", "Language"),
      field("aiUrl", "AI service URL"),
      field("ttsUrl", "TTS service URL"),
      field("voice", "Voice (e.g. af_heart, am_michael, bf_emma)"),
      field("serviceApiKey", "Service API key (if set on the server)", "password"),
    ),
  );
}

function workspacePanel(): HTMLElement {
  const connected = !!settings.workspaceToken;
  const field = (key: "workspaceUrl" | "workspaceToken", labelText: string, type = "text") =>
    h(
      "label",
      { text: labelText },
      h("input", {
        type,
        value: settings[key],
        placeholder: key === "workspaceToken" ? "gt_…  (web app → Settings → Extension tokens)" : "",
        onchange: async (e: Event) => {
          settings = { ...settings, [key]: (e.target as HTMLInputElement).value.trim() };
          await saveSettings(settings);
          render();
        },
      }),
    );
  return h(
    "details",
    { class: "settings", open: !connected },
    h("summary", { text: connected ? "Workspace: connected" : "Connect your workspace (to upload, edit, render video and share)" }),
    h(
      "div",
      { class: "grid" },
      field("workspaceUrl", "Workspace URL"),
      field("workspaceToken", "Extension token", "password"),
    ),
    h(
      "div",
      { class: "row", style: "margin-top:10px" },
      h("button", {
        text: "Test connection",
        disabled: !settings.workspaceToken,
        onclick: async () => {
          setStatus("Checking…");
          try {
            setStatus(`Connected as ${await checkWorkspace(settings)}.`);
          } catch (e) {
            setStatus((e as Error).message, true);
          }
        },
      }),
    ),
  );
}

async function upload() {
  if (busy || !steps.length) return;
  if (!settings.workspaceToken) return setStatus("Add your workspace URL and extension token first.", true);
  busy = true;
  render();
  try {
    const url = await uploadGuide(
      settings,
      {
        steps,
        meta,
        recording: video.screen,
        camera: video.camera,
        recordingHasAudio: !!video.meta?.hasAudio,
      },
      (f) => setStatus(`Uploading… ${Math.round(f * 100)}%`),
    );
    uploadedUrl = url;
    statusText = "Uploaded. Opening the editor…";
    statusError = false;
    location.href = url;
  } catch (e) {
    statusText = (e as Error).message;
    statusError = true;
  } finally {
    busy = false;
    render();
  }
}

function sizeText(b: Blob | null) {
  return b ? `${(b.size / 1_048_576).toFixed(1)} MB` : "";
}

async function generate() {
  if (busy || !steps.length) return;
  busy = true;
  render();
  setStatus(`Generating text for ${steps.length} steps…`);
  try {
    const out = await generateGuide(settings, steps);
    steps = out.steps;
    meta = out.meta;
    await saveSteps(steps);
    await saveMeta(meta);
    statusText = out.fallbackCount
      ? `Done. ${out.fallbackCount} step(s) used template text because the AI failed on them.`
      : `Done with ${out.meta.model ?? "AI"}.`;
    statusError = false;
  } catch (e) {
    statusText = `${(e as Error).message}. Is the AI service running at ${settings.aiUrl}?`;
    statusError = true;
  } finally {
    busy = false;
    render();
  }
}

/** One JSON file with everything the render worker needs (screenshots inline as data URLs). */
function exportBundle() {
  const bundle = {
    format: "guide-bundle/v1",
    exported_at: new Date().toISOString(),
    meta,
    settings: { language: settings.language, voice: settings.voice, app_name: settings.appName },
    steps: steps.map((s, i) => ({ ...s, index: i })),
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 1)], { type: "application/json" }));
  const a = h("a", { href: url, download: `guide-${new Date().toISOString().slice(0, 10)}.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function render() {
  const titleInput = h("input", {
    class: "guide-title",
    value: meta?.title ?? "Untitled guide",
    "aria-label": "Guide title",
    onchange: (e: Event) => {
      meta = { summary: "", intro_narration: "", outro_narration: "", ...meta, title: (e.target as HTMLInputElement).value };
      saveMeta(meta);
    },
  });
  app.replaceChildren(
    ...nodes(
    h(
      "header",
      {},
      titleInput,
      h(
        "div",
        { class: "toolbar" },
        h("button", {
          class: "primary",
          text: busy ? "Working…" : meta ? "Regenerate with AI" : "Generate with AI",
          disabled: busy || !steps.length,
          onclick: generate,
        }),
        h("button", {
          class: settings.workspaceToken ? "primary" : "",
          text: busy ? "Working…" : "Upload to workspace",
          disabled: busy || !steps.length,
          onclick: upload,
        }),
        h("button", { text: "Export JSON", disabled: !steps.length, onclick: exportBundle }),
        uploadedUrl && h("a", { href: uploadedUrl, text: "Open in editor" }),
        h("span", { id: "status", class: statusError ? "status error" : "status", text: statusText }),
      ),
      (video.screen || video.camera) &&
        h("div", {
          class: "raw",
          text: [
            video.screen && `Screen video ${sizeText(video.screen)}${video.meta?.hasAudio ? " with microphone" : ""}`,
            video.camera && `webcam ${sizeText(video.camera)}`,
          ]
            .filter(Boolean)
            .join(" · "),
        }),
    ),
    workspacePanel(),
    settingsPanel(),
    meta && metaCard(meta),
    ...(steps.length ? steps.map(stepCard) : [h("div", { class: "empty", text: "No steps recorded yet. Use the extension button to start recording." })]),
    ),
  );
}

(async () => {
  [steps, meta, settings] = await Promise.all([getSteps(), getMeta(), getSettings()]);
  const [vmeta, screen, camera] = await Promise.all([getVideoMeta(), getVideo("screen"), getVideo("camera")]);
  video = { meta: vmeta, screen, camera };
  render();
  // Opened by "Stop" with a workspace connected: upload straight away.
  if (new URLSearchParams(location.search).get("upload") === "1" && settings.workspaceToken && steps.length) {
    history.replaceState(null, "", location.pathname); // a reload shouldn't upload twice
    await upload();
  }
})();
