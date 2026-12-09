// Service worker: owns recording state, takes screenshots, stores steps, drives the recorder window.
//
// Timeline: step.timestamp_ms = ms since recording start, minus paused time. When screen video is
// recorded, "start" is the moment the MediaRecorder started, so step times line up with the video.

import { appendStep, clearRecording, getRecordingState, getSettings } from "./storage";
import type { CapturedAction, Message, RecordOptions, Status, StoredStep } from "./types";
import { DEFAULT_OPTIONS } from "./types";
import { clearVideo } from "./videoStore";

const CAPTURE_GAP_MS = 550; // Chrome allows ~2 captureVisibleTab calls per second
const DIRECT_NAV = new Set(["typed", "auto_bookmark", "generated", "keyword", "keyword_generated"]);

interface Session {
  recording: boolean;
  paused: boolean;
  pausedAt: number;
  pausedTotal: number;
  waitingForVideo: boolean;
  options: RecordOptions;
  targetTabId?: number;
  targetWindowId?: number;
  recorderWindowId?: number;
  error?: string;
  warnings?: string[];
}

const local = () => chrome.storage.local;
let lastCaptureAt = 0;
let queue: Promise<unknown> = Promise.resolve();
const pendingDirectNav = new Set<number>();
let recorderDone: (() => void) | null = null;

async function session(): Promise<Session> {
  const { session: s } = await local().get("session");
  return { recording: false, paused: false, pausedAt: 0, pausedTotal: 0, waitingForVideo: false, options: DEFAULT_OPTIONS, ...(s ?? {}) };
}
async function setSession(patch: Partial<Session>): Promise<Session> {
  const next = { ...(await session()), ...patch };
  // `recording` is mirrored at the top level: content scripts watch it to switch on/off.
  await local().set({ session: next, recording: next.recording && !next.paused });
  return next;
}

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn);
  queue = next.catch((e) => console.error("[guide] step failed", e));
  return next;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function screenshot(windowId: number): Promise<string | undefined> {
  const wait = lastCaptureAt + CAPTURE_GAP_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastCaptureAt = Date.now();
  try {
    return await chrome.tabs.captureVisibleTab(windowId, { format: "jpeg", quality: 75 });
  } catch (e) {
    console.warn("[guide] screenshot failed", e);
    return undefined;
  }
}

async function updateBadge() {
  const s = await session();
  const { stepIds } = await getRecordingState();
  await chrome.action.setBadgeBackgroundColor({ color: s.paused ? "#9a6700" : "#d93025" });
  await chrome.action.setBadgeText({
    text: s.waitingForVideo ? "…" : !s.recording ? "" : s.paused ? "II" : String(stepIds.length || "REC"),
  });
}

async function addStep(a: Omit<CapturedAction, "wantsScreenshot">, windowId?: number, withShot = true) {
  const s = await session();
  if (!s.recording || s.paused) return;
  const { startedAt, stepIds } = await getRecordingState();
  const shot = withShot && windowId !== undefined ? await screenshot(windowId) : undefined;
  const step: StoredStep = {
    id: crypto.randomUUID(),
    index: stepIds.length, // safe: addStep always runs inside enqueue()
    action: a.action,
    timestamp_ms: Math.max(0, Date.now() - startedAt - s.pausedTotal),
    url: a.url,
    page_title: a.page_title,
    element: a.element,
    value: a.value,
    key: a.key,
    highlight: a.highlight,
    screenshot: shot,
  };
  await appendStep(step);
  await updateBadge();
}

async function inject(tabId: number) {
  try {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ["content.js"] });
  } catch {
    // chrome://, Web Store and other protected pages can't be scripted; skip them.
  }
}

/** Starts the step timeline (immediately, or when the screen recorder reports it started). */
async function beginTimeline(at: number) {
  const s = await setSession({ recording: true, paused: false, pausedTotal: 0, waitingForVideo: false });
  await local().set({ startedAt: at });
  if (s.targetTabId === undefined) return updateBadge();
  const tab = await chrome.tabs.get(s.targetTabId).catch(() => null);
  if (!tab?.id) return updateBadge();
  if (s.targetWindowId !== undefined) await chrome.windows.update(s.targetWindowId, { focused: true }).catch(() => {});
  await inject(tab.id);
  await enqueue(() => addStep({ action: "navigate", url: tab.url ?? "", page_title: tab.title ?? "", element: {} }, tab.windowId));
  await updateBadge();
}

export async function startRecording(options: RecordOptions = DEFAULT_OPTIONS): Promise<Status> {
  const cur = await session();
  if (cur.recording || cur.waitingForVideo) return status();
  await clearRecording();
  await clearVideo();
  await local().set({ frameNonce: crypto.randomUUID() });
  await setSession({ warnings: [] });
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  await setSession({
    options,
    targetTabId: tab?.id,
    targetWindowId: tab?.windowId,
    recorderWindowId: undefined,
    error: undefined,
    paused: false,
    pausedTotal: 0,
  });

  if (!options.video) {
    await beginTimeline(Date.now());
    return status();
  }
  // The recorder page asks the browser for the screen/window/tab (needs a visible page + click).
  const params = new URLSearchParams({ mic: String(options.mic), camera: String(options.camera) });
  const win = await chrome.windows.create({
    url: chrome.runtime.getURL(`recorder.html?${params}`),
    type: "popup",
    width: 460,
    height: 420,
    focused: true,
  });
  await setSession({ waitingForVideo: true, recorderWindowId: win?.id });
  await updateBadge();
  return status();
}

async function stopRecorder(discard: boolean) {
  const s = await session();
  if (!s.options.video || s.recorderWindowId === undefined) return;
  const done = new Promise<void>((resolve) => (recorderDone = resolve));
  chrome.runtime.sendMessage({ type: "recorder-stop", discard } satisfies Message).catch(() => {});
  // Don't hang if the recorder window is already gone.
  await Promise.race([done, sleep(15_000)]);
  recorderDone = null;
  await chrome.windows.remove(s.recorderWindowId).catch(() => {});
}

export async function stopRecording(openReview = true): Promise<Status> {
  const s = await session();
  if (!s.recording && !s.waitingForVideo) return status();
  await queue; // let in-flight screenshots finish
  await stopRecorder(false);
  await setSession({ recording: false, paused: false, waitingForVideo: false, recorderWindowId: undefined });
  await updateBadge();
  if (openReview) {
    const { workspaceToken } = await getSettings();
    const { stepIds } = await getRecordingState();
    const upload = workspaceToken && stepIds.length ? "?upload=1" : "";
    await chrome.tabs.create({ url: chrome.runtime.getURL(`review.html${upload}`) });
  }
  return status();
}

export async function discardRecording(): Promise<Status> {
  await queue;
  await stopRecorder(true);
  await setSession({ recording: false, paused: false, waitingForVideo: false, recorderWindowId: undefined });
  await clearRecording();
  await clearVideo();
  await updateBadge();
  return status();
}

export async function pauseRecording(): Promise<Status> {
  const s = await session();
  if (!s.recording || s.paused) return status();
  await setSession({ paused: true, pausedAt: Date.now() });
  if (s.options.video) chrome.runtime.sendMessage({ type: "recorder-pause" } satisfies Message).catch(() => {});
  await updateBadge();
  return status();
}

export async function resumeRecording(): Promise<Status> {
  const s = await session();
  if (!s.recording || !s.paused) return status();
  await setSession({ paused: false, pausedTotal: s.pausedTotal + (Date.now() - s.pausedAt) });
  if (s.options.video) chrome.runtime.sendMessage({ type: "recorder-resume" } satisfies Message).catch(() => {});
  await updateBadge();
  return status();
}

async function status(): Promise<Status> {
  const s = await session();
  const { stepIds } = await getRecordingState();
  const settings = await getSettings();
  return {
    connected: !!settings.workspaceToken,
    workspaceUrl: settings.workspaceUrl,
    recording: s.recording,
    paused: s.paused,
    waitingForVideo: s.waitingForVideo,
    video: s.options.video,
    stepCount: stepIds.length,
    error: s.error,
    warnings: s.recording || s.waitingForVideo ? (s.warnings ?? []) : [],
  };
}

chrome.runtime.onMessage.addListener((msg: Message, sender, sendResponse) => {
  (async () => {
    switch (msg.type) {
      case "action": {
        const { wantsScreenshot, ...action } = msg.payload;
        await enqueue(() => addStep(action, sender.tab?.windowId, wantsScreenshot));
        return { ok: true };
      }
      case "start":
        return startRecording(msg.options);
      case "stop":
        return stopRecording();
      case "discard":
        return discardRecording();
      case "pause":
        return pauseRecording();
      case "resume":
        return resumeRecording();
      case "status":
        return status();
      case "connect":
        await connectWorkspace();
        return status();
      case "recorder-started": {
        const s = await setSession({ warnings: msg.warnings ?? [] });
        // Move the recorder out of the way and go back to the page being recorded.
        if (s.recorderWindowId !== undefined) await chrome.windows.update(s.recorderWindowId, { state: "minimized" }).catch(() => {});
        await beginTimeline(msg.at);
        return { ok: true };
      }
      case "recorder-ended":
        return stopRecording();
      case "recorder-failed":
        await setSession({ waitingForVideo: false, recording: false, error: msg.error });
        await updateBadge();
        return { ok: true };
      case "recorder-done":
        recorderDone?.();
        return { ok: true };
      default:
        return undefined; // recorder-* messages meant for the recorder page
    }
  })().then(sendResponse, (e) => sendResponse({ error: String(e) }));
  return true;
});

// Closing the recorder window = stop (chunks recorded so far are kept).
chrome.windows.onRemoved.addListener(async (windowId) => {
  const s = await session();
  if (s.recorderWindowId !== windowId) return;
  recorderDone?.();
  if (s.recording) await stopRecording();
  else if (s.waitingForVideo) await setSession({ waitingForVideo: false, recorderWindowId: undefined }).then(updateBadge);
});

chrome.webNavigation.onCommitted.addListener(async (d) => {
  if (d.frameId !== 0 || !(await session()).recording) return;
  if (DIRECT_NAV.has(d.transitionType)) pendingDirectNav.add(d.tabId);
});

chrome.webNavigation.onCompleted.addListener(async (d) => {
  const s = await session();
  if (!s.recording) return;
  if (d.frameId !== 0) {
    // An iframe finished loading: record inside it too.
    await chrome.scripting.executeScript({ target: { tabId: d.tabId, frameIds: [d.frameId] }, files: ["content.js"] }).catch(() => {});
    return;
  }
  await inject(d.tabId);
  if (pendingDirectNav.delete(d.tabId)) {
    const tab = await chrome.tabs.get(d.tabId);
    await enqueue(() =>
      addStep({ action: "navigate", url: tab.url ?? d.url, page_title: tab.title ?? "", element: {} }, tab.windowId, !!tab.active),
    );
  }
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  if ((await session()).recording) await inject(tabId);
});

// ---- One-click connect --------------------------------------------------------------------
// Opens <workspace>/extension/connect?from=extension. That page (signed in) creates a token and puts
// it in #guide-recorder-connect; we read it from that tab only, and only on the workspace's origin.

async function connectWorkspace() {
  const { workspaceUrl } = await getSettings();
  const base = workspaceUrl.replace(/\/$/, "");
  const tab = await chrome.tabs.create({ url: `${base}/extension/connect?from=extension` });
  await chrome.storage.session.set({ connectTab: { id: tab.id, origin: new URL(base).origin } });
}

chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== "complete" || !tab.url) return;
  const { connectTab } = await chrome.storage.session.get("connectTab");
  if (!connectTab || connectTab.id !== tabId) return;
  const url = new URL(tab.url);
  if (url.origin !== connectTab.origin || url.pathname !== "/extension/connect") return; // e.g. still on /login
  const [res] = await chrome.scripting
    .executeScript({
      target: { tabId },
      func: () =>
        new Promise<string | null>((resolve) => {
          let tries = 0;
          const t = setInterval(() => {
            const el = document.getElementById("guide-recorder-connect");
            if (el || ++tries > 80) {
              clearInterval(t);
              resolve(el?.dataset.token ?? null);
            }
          }, 250);
        }),
    })
    .catch(() => [null]);
  const token = res?.result;
  if (typeof token !== "string" || !token.startsWith("gt_")) return;
  const settings = await getSettings();
  await chrome.storage.local.set({ settings: { ...settings, workspaceUrl: url.origin, workspaceToken: token } });
  await chrome.storage.session.remove("connectTab");
});

// Exposed for the end-to-end test (test/e2e.mjs) to drive recording without the popup.
Object.assign(globalThis, {
  __guideTest: { startRecording, stopRecording, discardRecording, pauseRecording, resumeRecording, status, connectWorkspace },
});
