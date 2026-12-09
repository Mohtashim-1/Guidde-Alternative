import type { RecordOptions, Status } from "./types";
import { DEFAULT_OPTIONS } from "./types";
import { h, nodes, send } from "./ui";

const app = document.getElementById("app")!;
let options: RecordOptions = DEFAULT_OPTIONS;
let confirmDiscard = false;

function toggle(key: keyof RecordOptions, icon: string, title: string, sub: string, disabled = false) {
  return h(
    "label",
    { class: disabled ? "opt disabled" : "opt" },
    h("span", { class: "opt-ico", text: icon }),
    h("span", { class: "opt-text" }, h("b", { text: title }), h("small", { text: sub })),
    h("input", {
      type: "checkbox",
      class: "switch",
      checked: options[key],
      disabled,
      onchange: (e: Event) => {
        options = { ...options, [key]: (e.target as HTMLInputElement).checked };
        if (key === "video" && !options.video) options = { ...options, mic: false, camera: false };
        chrome.storage.local.set({ recordOptions: options });
        refresh();
      },
    }),
  );
}

function header(s: Status) {
  const host = (() => {
    try {
      return new URL(s.workspaceUrl).host;
    } catch {
      return s.workspaceUrl;
    }
  })();
  return h(
    "header",
    {},
    h("span", { class: "logo", text: "▶" }),
    h("span", { class: "brand", text: "Guide Recorder" }),
    s.connected
      ? h("button", { class: "link", title: `Open your guides on ${host}`, text: "My guides ↗", onclick: () => openUrl(s.workspaceUrl) })
      : null,
  );
}

function render(s: Status) {
  const active = s.recording || s.waitingForVideo;
  if (!active) confirmDiscard = false;

  if (!s.connected && !active) {
    app.replaceChildren(
      header(s),
      h(
        "div",
        { class: "connect" },
        h("div", { class: "art", text: "🔗" }),
        h("h2", { text: "Connect your workspace" }),
        h("p", { text: "Sign in once. Every recording then uploads, the AI writes the guide, and the editor opens." }),
        h("button", { class: "primary big", text: "Connect to workspace", onclick: () => act("connect") }),
        h("button", { class: "link", text: "Record without connecting", onclick: () => renderRecorder(s, true) }),
      ),
    );
    return;
  }
  renderRecorder(s);
}

function renderRecorder(s: Status, offline = false) {
  const active = s.recording || s.waitingForVideo;
  const statusLine = s.waitingForVideo
    ? "Pick what to record in the recorder window"
    : s.recording
      ? `${s.paused ? "Paused" : "Recording"} · ${s.stepCount} step${s.stepCount === 1 ? "" : "s"}`
      : null;

  app.replaceChildren(
    ...nodes(
      header(s),
      statusLine &&
        h(
          "div",
          { class: `live ${s.paused ? "paused" : ""}` },
          h("span", { class: s.recording && !s.paused ? "dot on" : "dot" }),
          h("span", { text: statusLine }),
        ),
      s.error && !active && h("p", { class: "error", text: s.error }),
      s.recording &&
        s.warnings.length > 0 &&
        h("div", { class: "warn" }, ...s.warnings.map((w) => h("p", { text: w })), h("button", { class: "link small", text: "Open permission settings", onclick: openPermissions })),
      !active &&
        h(
          "div",
          { class: "opts" },
          toggle("video", "🖥", "Screen video", "Record the tab, a window or the screen"),
          toggle("mic", "🎙", "Microphone", "Use your own voice", !options.video),
          toggle("camera", "📷", "Webcam bubble", "Show your face in the video", !options.video),
        ),
      !active && h("button", { class: "record", onclick: () => act("start") }, h("span", { class: "rec-dot" }), h("span", { text: "Start recording" })),
      s.recording &&
        h(
          "div",
          { class: "row" },
          s.paused
            ? h("button", { class: "secondary", text: "▶ Resume", onclick: () => act("resume") })
            : h("button", { class: "secondary", text: "❚❚ Pause", onclick: () => act("pause") }),
          h("button", { class: "stop", text: "■ Stop", onclick: () => act("stop") }),
        ),
      active && h("button", { class: "link danger", text: confirmDiscard ? "Click again to discard" : "Discard recording", onclick: discard }),
      !active && s.stepCount > 0 && h("button", { class: "link", text: `Open last recording (${s.stepCount} steps)`, onclick: openReview }),
      h("p", {
        class: "hint",
        text: s.recording
          ? "Click through your task. Every click becomes a step with a screenshot. Passwords are blurred."
          : offline || !s.connected
            ? "Not connected: the recording opens in a local review page."
            : "Tip: record on the website you want to explain. Chrome’s own pages (chrome://) can’t be recorded.",
      }),
      !active && h("button", { class: "link small", text: "Settings", onclick: openReview }),
    ),
  );
}

async function discard() {
  if (!confirmDiscard) {
    confirmDiscard = true;
    return refresh();
  }
  render(await send<Status>({ type: "discard" }));
}

async function act(type: "start" | "stop" | "pause" | "resume" | "connect") {
  const s = await send<Status>(type === "start" ? { type, options } : { type });
  render(s);
  if (type !== "pause") window.close(); // get out of the way of the page
}

function openReview() {
  chrome.tabs.create({ url: chrome.runtime.getURL("review.html") });
  window.close();
}

function openPermissions() {
  openUrl(`chrome://settings/content/siteDetails?site=${encodeURIComponent(`chrome-extension://${chrome.runtime.id}`)}`);
}

function openUrl(url: string) {
  chrome.tabs.create({ url });
  window.close();
}

const refresh = () => send<Status>({ type: "status" }).then(render);

chrome.storage.local.get("recordOptions").then(({ recordOptions }) => {
  options = { ...DEFAULT_OPTIONS, ...(recordOptions ?? {}) };
  refresh();
});
