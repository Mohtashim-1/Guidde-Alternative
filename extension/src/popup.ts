import type { RecordOptions, Status } from "./types";
import { DEFAULT_OPTIONS } from "./types";
import { h, nodes, send } from "./ui";

const app = document.getElementById("app")!;
let options: RecordOptions = DEFAULT_OPTIONS;

function toggle(key: keyof RecordOptions, text: string, disabled = false) {
  return h(
    "label",
    { class: disabled ? "opt disabled" : "opt" },
    h("input", {
      type: "checkbox",
      checked: options[key],
      disabled,
      onchange: (e: Event) => {
        options = { ...options, [key]: (e.target as HTMLInputElement).checked };
        if (key === "video" && !options.video) options = { ...options, mic: false, camera: false };
        chrome.storage.local.set({ recordOptions: options });
        send<Status>({ type: "status" }).then(render);
      },
    }),
    h("span", { text }),
  );
}

function render(s: Status) {
  const active = s.recording || s.waitingForVideo;
  const label = s.waitingForVideo
    ? "Choose what to record in the recorder window"
    : s.recording
      ? `${s.paused ? "Paused" : "Recording"} · ${s.stepCount} steps`
      : s.stepCount
        ? `${s.stepCount} steps recorded`
        : "Not recording";
  app.replaceChildren(
    ...nodes(
      h("h1", { text: "Guide Recorder" }),
      h("div", { class: "status" }, h("span", { class: s.recording && !s.paused ? "dot on" : "dot" }), h("span", { text: label })),
      s.error && !active && h("p", { class: "hint error", text: s.error }),
      !active &&
        h(
          "div",
          { class: "opts" },
          toggle("video", "Record screen video"),
          toggle("mic", "Microphone (voiceover)", !options.video),
          toggle("camera", "Webcam bubble", !options.video),
        ),
      !active && h("button", { class: "primary", text: "Start recording", onclick: () => act("start") }),
      s.recording &&
        h(
          "div",
          { class: "row" },
          s.paused
            ? h("button", { text: "Resume", onclick: () => act("resume") })
            : h("button", { text: "Pause", onclick: () => act("pause") }),
          h("button", { class: "stop", text: "Stop", onclick: () => act("stop") }),
        ),
      active && h("button", { class: "ghost", text: "Discard recording", onclick: discard }),
      !active && s.stepCount > 0 && h("button", { text: "Open last recording", onclick: openReview }),
      !active && h("button", { class: "ghost", text: "Settings · connect workspace", onclick: openReview }),
      h("p", {
        class: "hint",
        text: s.recording
          ? "Click through your workflow. Typed text is not saved as text, but shows in screenshots. Password fields are blurred."
          : s.stepCount
            ? "Starting a new recording replaces the last one."
            : "Records each click and page as a step with a screenshot.",
      }),
    ),
  );
}

let confirmDiscard = false;
async function discard(e: Event) {
  const btn = e.currentTarget as HTMLButtonElement;
  if (!confirmDiscard) {
    confirmDiscard = true;
    btn.textContent = "Click again to discard";
    return;
  }
  render(await send<Status>({ type: "discard" }));
}

async function act(type: "start" | "stop" | "pause" | "resume") {
  const s = await send<Status>(type === "start" ? { type, options } : { type });
  render(s);
  if (type === "start" || type === "resume" || type === "stop") window.close(); // get out of the way
}

function openReview() {
  chrome.tabs.create({ url: chrome.runtime.getURL("review.html") });
  window.close();
}

chrome.storage.local.get("recordOptions").then(({ recordOptions }) => {
  options = { ...DEFAULT_OPTIONS, ...(recordOptions ?? {}) };
  send<Status>({ type: "status" }).then(render);
});
