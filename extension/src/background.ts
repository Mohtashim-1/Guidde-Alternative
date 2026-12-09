// Service worker: owns recording state, takes screenshots, stores steps.

import { appendStep, clearRecording, getRecordingState } from "./storage";
import type { CapturedAction, Message, Status, StoredStep } from "./types";

// Chrome allows ~2 captureVisibleTab calls per second.
const CAPTURE_GAP_MS = 550;
// Navigations the user started directly (not by clicking something we already recorded).
const DIRECT_NAV = new Set(["typed", "auto_bookmark", "generated", "keyword", "keyword_generated"]);

let lastCaptureAt = 0;
let queue: Promise<unknown> = Promise.resolve();
const pendingDirectNav = new Set<number>();

/** Run store operations one at a time, in arrival order. */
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
    console.warn("[guide] screenshot failed", e); // e.g. chrome:// pages, window minimized
    return undefined;
  }
}

async function updateBadge(recording: boolean, count: number) {
  await chrome.action.setBadgeBackgroundColor({ color: "#d93025" });
  await chrome.action.setBadgeText({ text: recording ? String(count || "REC") : "" });
}

async function addStep(a: Omit<CapturedAction, "wantsScreenshot">, windowId?: number, withShot = true) {
  const { recording, startedAt, stepIds } = await getRecordingState();
  if (!recording) return;
  const shot = withShot && windowId !== undefined ? await screenshot(windowId) : undefined;
  const step: StoredStep = {
    id: crypto.randomUUID(),
    index: stepIds.length, // safe: addStep always runs inside enqueue()
    action: a.action,
    timestamp_ms: Date.now() - startedAt,
    url: a.url,
    page_title: a.page_title,
    element: a.element,
    value: a.value,
    key: a.key,
    highlight: a.highlight,
    screenshot: shot,
  };
  await updateBadge(true, await appendStep(step));
}

async function inject(tabId: number) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
  } catch {
    // chrome://, Web Store and other protected pages can't be scripted; skip them.
  }
}

export async function startRecording(): Promise<Status> {
  await clearRecording();
  await chrome.storage.local.set({ recording: true, startedAt: Date.now() });
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab?.id !== undefined) {
    await inject(tab.id);
    // First step: where the guide starts.
    await enqueue(() =>
      addStep({ action: "navigate", url: tab.url ?? "", page_title: tab.title ?? "", element: {} }, tab.windowId),
    );
  }
  await updateBadge(true, (await getRecordingState()).stepIds.length);
  return status();
}

export async function stopRecording(openReview = true): Promise<Status> {
  await queue; // let in-flight screenshots finish
  await chrome.storage.local.set({ recording: false });
  await updateBadge(false, 0);
  if (openReview) await chrome.tabs.create({ url: chrome.runtime.getURL("review.html") });
  return status();
}

async function status(): Promise<Status> {
  const { recording, stepIds } = await getRecordingState();
  return { recording, stepCount: stepIds.length };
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
        return startRecording();
      case "stop":
        return stopRecording();
      case "status":
        return status();
    }
  })().then(sendResponse, (e) => sendResponse({ error: String(e) }));
  return true; // async response
});

chrome.webNavigation.onCommitted.addListener(async (d) => {
  if (d.frameId !== 0 || !(await getRecordingState()).recording) return;
  if (DIRECT_NAV.has(d.transitionType)) pendingDirectNav.add(d.tabId);
});

chrome.webNavigation.onCompleted.addListener(async (d) => {
  if (d.frameId !== 0 || !(await getRecordingState()).recording) return;
  await inject(d.tabId);
  if (pendingDirectNav.delete(d.tabId)) {
    const tab = await chrome.tabs.get(d.tabId);
    await enqueue(() =>
      addStep({ action: "navigate", url: tab.url ?? d.url, page_title: tab.title ?? "", element: {} }, tab.windowId, !!tab.active),
    );
  }
});

// Switching to a tab that was open before recording started: make sure it's being recorded.
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  if ((await getRecordingState()).recording) await inject(tabId);
});

// Exposed for the end-to-end test (test/e2e.mjs) to drive recording without the popup.
Object.assign(globalThis, { __guideTest: { startRecording, stopRecording } });
