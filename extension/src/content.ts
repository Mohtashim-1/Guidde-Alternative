// Injected into recorded tabs. Listens for user actions and sends them to the background.
// Injected again on every page load while recording; the window flag prevents double listeners.

import { describeElement, highlightOf, isTextEntry, resolveTarget, SENSITIVE_SELECTOR } from "./dom";
import type { ActionType, CapturedAction, Highlight } from "./types";

declare global {
  interface Window {
    __guideRecorder?: { active: boolean };
  }
}

const BLUR_STYLE_ID = "__guide_recorder_blur";

function setBlur(on: boolean) {
  const existing = document.getElementById(BLUR_STYLE_ID);
  if (on && !existing) {
    const style = document.createElement("style");
    style.id = BLUR_STYLE_ID;
    style.textContent = `${SENSITIVE_SELECTOR} { filter: blur(6px) !important; }`;
    (document.head ?? document.documentElement).appendChild(style);
  } else if (!on && existing) {
    existing.remove();
  }
}

// Iframes: a child frame can't know where it sits on the tab's screenshot, so it hands each action
// to its parent frame (window.postMessage with a per-recording nonce). Each parent shifts the
// highlight by the iframe's position and passes it up; the top frame sends it to the background.
const IS_TOP = window === window.top;
let frameNonce: string | undefined;

interface FrameMessage {
  __guideFrame: string;
  payload: CapturedAction;
}

function forward(payload: CapturedAction): boolean {
  if (IS_TOP) {
    try {
      chrome.runtime.sendMessage({ type: "action", payload });
      return true;
    } catch {
      return false; // extension reloaded: this content script is orphaned
    }
  }
  if (!frameNonce) return true; // nonce not loaded yet; drop rather than send unpositioned
  window.parent.postMessage({ __guideFrame: frameNonce, payload } satisfies FrameMessage, "*");
  return true;
}

function offsetHighlight(hl: Highlight | undefined, frame: HTMLIFrameElement): Highlight | undefined {
  if (!hl) return hl;
  const r = frame.getBoundingClientRect();
  return {
    ...hl,
    x: Math.round(hl.x + r.left + frame.clientLeft),
    y: Math.round(hl.y + r.top + frame.clientTop),
    viewport_width: window.innerWidth,
    viewport_height: window.innerHeight,
  };
}

function listenForChildFrames(state: { active: boolean }) {
  window.addEventListener("message", (e) => {
    const data = e.data as FrameMessage | undefined;
    if (!state.active || !frameNonce || !data || data.__guideFrame !== frameNonce || !data.payload) return;
    // Only accept messages from a direct child iframe of this document.
    const frame = Array.from(document.querySelectorAll("iframe, frame")).find(
      (f) => (f as HTMLIFrameElement).contentWindow === e.source,
    ) as HTMLIFrameElement | undefined;
    if (!frame) return;
    const payload: CapturedAction = { ...data.payload, highlight: offsetHighlight(data.payload.highlight, frame) };
    if (IS_TOP) {
      // Steps describe the page the user sees; keep the frame's own URL out of it.
      payload.url = location.href;
      payload.page_title = document.title;
    }
    forward(payload);
  });
}

function init() {
  const state: { active: boolean } = { active: true };
  window.__guideRecorder = state;
  setBlur(true);
  chrome.storage.local.get(["frameNonce", "recording"]).then((v) => {
    // v can be missing in a script left behind by an extension reload.
    frameNonce = v?.frameNonce;
    state.active = !!v?.recording; // injected while paused -> stay quiet until resumed
    setBlur(state.active);
  });
  listenForChildFrames(state);

  // Value of each text field when it got focus, so we only record real edits, once.
  const lastValue = new WeakMap<Element, string>();

  const fieldValue = (el: Element): string =>
    el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : (el.textContent ?? "");

  function send(action: ActionType, el: Element, extra: Partial<CapturedAction> = {}) {
    const payload: CapturedAction = {
      action,
      url: location.href,
      page_title: document.title,
      element: describeElement(el),
      highlight: highlightOf(el, window),
      wantsScreenshot: true,
      ...extra,
    };
    if (!forward(payload)) state.active = false;
  }

  function flushInput(el: Element) {
    const now = fieldValue(el);
    if (now === (lastValue.get(el) ?? "")) return;
    lastValue.set(el, now);
    // The typed text never leaves the page: "" tells the AI "the user typed something here".
    send("input", el, { value: "" });
  }

  const opts = { capture: true, passive: true } as const;

  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!state.active || !e.isTrusted || e.button !== 0) return;
      const raw = e.composedPath()[0];
      if (!(raw instanceof Element)) return;
      const el = resolveTarget(raw);
      // Clicking into a text box or opening a <select> is described by the input/select step.
      if (isTextEntry(el) || el instanceof HTMLSelectElement) return;
      send("click", el);
    },
    opts,
  );

  document.addEventListener(
    "focusin",
    (e) => {
      const el = e.target;
      if (el instanceof Element && isTextEntry(el) && !lastValue.has(el)) lastValue.set(el, fieldValue(el));
    },
    opts,
  );

  document.addEventListener(
    "change",
    (e) => {
      if (!state.active || !e.isTrusted) return;
      const el = e.target;
      if (el instanceof HTMLSelectElement) {
        const option = el.selectedOptions[0];
        send("select", el, { value: el.matches(SENSITIVE_SELECTOR) ? "" : (option?.text ?? el.value) });
      } else if (el instanceof Element && isTextEntry(el)) {
        flushInput(el);
      }
    },
    opts,
  );

  document.addEventListener(
    "focusout",
    (e) => {
      // contenteditable fields don't fire "change".
      const el = e.target;
      if (state.active && el instanceof HTMLElement && el.isContentEditable) flushInput(el);
    },
    opts,
  );

  document.addEventListener(
    "keydown",
    (e) => {
      if (!state.active || !e.isTrusted || e.key !== "Enter" || e.isComposing) return;
      const el = e.target;
      if (!(el instanceof HTMLInputElement) || !isTextEntry(el)) return;
      flushInput(el); // keep order: "type email" comes before "press Enter"
      send("keypress", el, { key: "Enter" });
    },
    opts,
  );

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.frameNonce) frameNonce = changes.frameNonce.newValue;
    if (changes.recording) {
      state.active = !!changes.recording.newValue;
      setBlur(state.active);
    }
  });
}

if (window.__guideRecorder) {
  const st = window.__guideRecorder;
  chrome.storage.local.get(["recording", "frameNonce"]).then((v) => {
    frameNonce = v?.frameNonce ?? frameNonce;
    st.active = !!v?.recording;
    setBlur(st.active);
  });
} else {
  init();
}
