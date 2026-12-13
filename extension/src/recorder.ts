// Recorder window: records the screen/window/tab (browser picker), optional microphone and an
// optional webcam stream into IndexedDB. The service worker can't use media APIs, so it opens
// this page and talks to it with runtime messages.

import type { Message } from "./types";
import { h, icon, nodes, send } from "./ui";
import { addChunk, saveMeta } from "./videoStore";

const params = new URLSearchParams(location.search);
const wantMic = params.get("mic") === "true";
const wantCamera = params.get("camera") === "true";
const app = document.getElementById("app")!;

const MIME = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"].find((m) =>
  MediaRecorder.isTypeSupported(m),
)!;

let screen: MediaRecorder | null = null;
let camera: MediaRecorder | null = null;
let streams: MediaStream[] = [];
let hasAudio = false;
let finished = false;
const writes: Promise<unknown>[] = [];
let warnings: string[] = [];

/** Plain-language reason a microphone/webcam request failed. */
function deviceProblem(device: "Microphone" | "Webcam", e: unknown): string {
  const name = (e as DOMException)?.name;
  if (name === "NotAllowedError" || name === "SecurityError")
    return `${device} is blocked for this extension. Allow it in the extension's settings, then try again.`;
  if (name === "NotFoundError" || name === "OverconstrainedError") return `No ${device.toLowerCase()} found. Plug one in and try again.`;
  if (name === "NotReadableError" || name === "AbortError")
    return `${device} is busy in another app (a call or another recorder). Close it and try again.`;
  return `${device} could not start (${name ?? "unknown error"}).`;
}

function openPermissionSettings() {
  const site = encodeURIComponent(`chrome-extension://${chrome.runtime.id}`);
  chrome.tabs.create({ url: `chrome://settings/content/siteDetails?site=${site}` });
}

type State = "idle" | "starting" | "recording" | "paused" | "error" | "done";

// Elapsed recording time, paused while the recording is paused.
let elapsedMs = 0;
let runningSince = 0;
let ticker = 0;
function clock(state: State) {
  if (state === "recording" && !runningSince) runningSince = Date.now();
  if (state !== "recording" && runningSince) {
    elapsedMs += Date.now() - runningSince;
    runningSince = 0;
  }
  clearInterval(ticker);
  const paint = () => {
    const el = document.getElementById("timer");
    if (!el) return;
    const s = Math.floor((elapsedMs + (runningSince ? Date.now() - runningSince : 0)) / 1000);
    el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  if (state === "recording") ticker = window.setInterval(paint, 500);
  queueMicrotask(paint);
}

const COPY: Record<State, [string, string]> = {
  idle: ["Ready to record", "Pick the screen, window or tab to record. This window minimizes when recording starts."],
  starting: ["Choose what to share", "Select a screen, window or tab in Chrome's picker."],
  recording: ["Recording", "Do your task as usual. Every click becomes a step."],
  paused: ["Paused", "Resume from the extension button when you're ready."],
  error: ["Couldn't start", ""],
  done: ["Recording saved", "Your guide is being prepared. You can close this window."],
};

function sourceRow(ico: "monitor" | "mic" | "camera", label: string, on: boolean) {
  return h(
    "li",
    { class: on ? "src" : "src off" },
    h("span", { class: "src-ico" }, icon(ico, 16)),
    h("span", { class: "src-label", text: label }),
    h("span", { class: "src-state" }, icon(on ? "check" : "x", 14), h("span", { text: on ? "On" : "Off" })),
  );
}

function view(state: State, error = "") {
  clock(state);
  const live = state === "recording" || state === "paused";
  const badge =
    state === "done" ? h("div", { class: "hero ok" }, icon("check", 28))
    : state === "error" ? h("div", { class: "hero bad" }, icon("alert", 26))
    : state === "paused" ? h("div", { class: "hero paused" }, icon("pause", 26))
    : h("div", { class: state === "recording" ? "hero rec live" : "hero rec" }, h("span", { class: "rec-core" }));
  app.replaceChildren(
    ...nodes(
      h("div", { class: "brand" }, h("span", { class: "logo" }), h("span", { text: "Guide Recorder" })),
      badge,
      h("h1", { text: COPY[state][0] }),
      live && h("div", { class: "timer", id: "timer", text: "0:00" }),
      h("p", { class: "lead", text: state === "error" ? error : COPY[state][1] }),
      (state === "idle" || state === "starting") &&
        h("ul", { class: "sources" }, sourceRow("monitor", "Screen", true), sourceRow("mic", "Microphone", wantMic), sourceRow("camera", "Webcam", wantCamera)),
      warnings.length > 0 &&
        h(
          "div",
          { class: "warn" },
          h("div", { class: "warn-head" }, icon("alert", 15), h("span", { text: "Some devices didn't start" })),
          ...warnings.map((w) => h("p", { text: w })),
          h("p", { class: "hint", text: "The recording continues without them. The AI voiceover is used instead of your voice." }),
          h("button", { class: "link", text: "Open permission settings", onclick: openPermissionSettings }),
        ),
      h(
        "div",
        { class: "actions" },
        ...nodes(
          state === "idle" && h("button", { class: "primary big", text: "Choose what to record", onclick: start }),
          state === "idle" && h("button", { class: "plain", text: "Cancel", onclick: () => window.close() }),
          state === "starting" && h("button", { class: "primary big", text: "Waiting for your choice…", disabled: true }),
          state === "error" && h("button", { class: "primary big", text: "Try again", onclick: start }),
          state === "error" && h("button", { class: "plain", text: "Close", onclick: () => window.close() }),
          state === "done" && h("button", { class: "primary big", text: "Close window", onclick: () => window.close() }),
        ),
      ),
      live && h("p", { class: "hint", text: "Pause or stop from the extension button. Closing this window stops the recording." }),
    ),
  );
}

function record(stream: MediaStream, kind: "screen" | "camera"): MediaRecorder {
  const rec = new MediaRecorder(stream, { mimeType: MIME, videoBitsPerSecond: kind === "screen" ? 2_500_000 : 600_000 });
  rec.ondataavailable = (e) => {
    if (e.data.size) writes.push(addChunk(kind, e.data));
  };
  return rec;
}

async function start() {
  view("starting");
  warnings = [];
  hasAudio = false;
  camera = null;
  stopTracks();
  try {
    // Ask for microphone/webcam before the screen picker, so Chrome's permission prompt is not
    // hidden or dismissed by the picker.
    const extra: MediaStreamTrack[] = [];
    if (wantMic) {
      try {
        const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        streams.push(mic);
        extra.push(...mic.getAudioTracks());
        hasAudio = true;
      } catch (e) {
        console.warn(`[guide] microphone unavailable: ${(e as Error)?.name}: ${(e as Error)?.message}`);
        warnings.push(deviceProblem("Microphone", e));
      }
    }
    let cam: MediaStream | null = null;
    if (wantCamera) {
      try {
        cam = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: "user" } });
        streams.push(cam);
      } catch (e) {
        console.warn(`[guide] webcam unavailable: ${(e as Error)?.name}: ${(e as Error)?.message}`);
        warnings.push(deviceProblem("Webcam", e));
      }
    }
    const display = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 30 },
      audio: false,
    });
    streams.push(display);
    const tracks = [...display.getVideoTracks(), ...extra];
    if (cam) camera = record(cam, "camera");
    // "Stop sharing" in the browser bar ends the recording.
    display.getVideoTracks()[0].addEventListener("ended", () => {
      if (!finished) send({ type: "recorder-ended" } satisfies Message);
    });

    screen = record(new MediaStream(tracks), "screen");
    screen.onstart = () => {
      view("recording");
      send({ type: "recorder-started", at: Date.now(), warnings } satisfies Message);
    };
    camera?.start(1000);
    screen.start(1000);
  } catch (e) {
    stopTracks();
    const err = e as DOMException;
    const msg = err.name === "NotAllowedError" ? "Recording was cancelled or not allowed." : `Could not start recording: ${err.message}`;
    view("error", msg);
    send({ type: "recorder-failed", error: msg } satisfies Message);
  }
}

function stopTracks() {
  for (const s of streams) for (const t of s.getTracks()) t.stop();
  streams = [];
}

function stopped(rec: MediaRecorder | null): Promise<void> {
  if (!rec || rec.state === "inactive") return Promise.resolve();
  return new Promise((resolve) => {
    rec.addEventListener("stop", () => resolve(), { once: true });
    rec.stop();
  });
}

async function finish(discard: boolean) {
  if (finished) return;
  finished = true;
  await Promise.all([stopped(screen), stopped(camera)]);
  stopTracks();
  await Promise.allSettled(writes);
  if (!discard) {
    await saveMeta({ hasScreen: !!screen, hasCamera: !!camera, hasAudio, mimeType: MIME });
  }
  view("done");
}

chrome.runtime.onMessage.addListener((msg: Message, _sender, sendResponse) => {
  switch (msg.type) {
    case "recorder-stop":
      finish(msg.discard).finally(() => send({ type: "recorder-done" } satisfies Message));
      break;
    case "recorder-pause":
      if (screen?.state === "recording") screen.pause();
      if (camera?.state === "recording") camera.pause();
      view("paused");
      break;
    case "recorder-resume":
      if (screen?.state === "paused") screen.resume();
      if (camera?.state === "paused") camera.resume();
      view("recording");
      break;
    default:
      return false;
  }
  sendResponse({ ok: true });
  return false;
});

// Closing the window mid-recording: flush what we can (the service worker treats it as stop).
window.addEventListener("beforeunload", () => {
  if (!finished && screen) {
    screen.requestData();
    void saveMeta({ hasScreen: true, hasCamera: !!camera, hasAudio, mimeType: MIME });
  }
});

view("idle");
