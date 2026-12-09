// Injected into recorded tabs. Listens for user actions and sends them to the background.
// Injected again on every page load while recording; the window flag prevents double listeners.

import { describeElement, highlightOf, isTextEntry, resolveTarget, SENSITIVE_SELECTOR } from "./dom";
import type { ActionType, CapturedAction } from "./types";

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

function init() {
  const state: { active: boolean } = { active: true };
  window.__guideRecorder = state;
  setBlur(true);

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
    try {
      chrome.runtime.sendMessage({ type: "action", payload });
    } catch {
      // Extension was reloaded; this old content script is orphaned.
      state.active = false;
    }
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
    if (area === "local" && changes.recording) {
      state.active = !!changes.recording.newValue;
      setBlur(state.active);
    }
  });
}

if (window.__guideRecorder) {
  window.__guideRecorder.active = true;
  setBlur(true);
} else {
  init();
}
