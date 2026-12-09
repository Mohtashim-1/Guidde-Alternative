// Pure DOM helpers: find what the user really interacted with and describe it.
// Kept free of chrome.* APIs so it can be unit-tested with jsdom.

import type { ElementInfo, Highlight } from "./types";

const INTERACTIVE = [
  "a[href]",
  "button",
  "input",
  "select",
  "textarea",
  "summary",
  "label",
  "[role=button]",
  "[role=link]",
  "[role=menuitem]",
  "[role=menuitemcheckbox]",
  "[role=menuitemradio]",
  "[role=tab]",
  "[role=checkbox]",
  "[role=radio]",
  "[role=switch]",
  "[role=option]",
  "[role=combobox]",
  "[role=treeitem]",
  "[contenteditable=''],[contenteditable=true]",
  "[onclick]",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

const IMPLICIT_ROLE: Record<string, string> = {
  a: "link",
  button: "button",
  select: "combobox",
  textarea: "textbox",
  summary: "button",
  img: "img",
};

const MAX = 120;

export function clean(text: string | null | undefined, max = MAX): string | undefined {
  if (!text) return undefined;
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return undefined;
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}

/** The element a click "means": the nearest interactive ancestor of the raw target. */
export function resolveTarget(raw: Element): Element {
  return raw.closest(INTERACTIVE) ?? raw;
}

/** Text inputs: clicking into them is noise; the typing step describes the action. */
export function isTextEntry(el: Element): boolean {
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLElement && el.isContentEditable) return true;
  if (el instanceof HTMLInputElement) {
    const nonText = ["button", "submit", "reset", "checkbox", "radio", "file", "image", "color", "range"];
    return !nonText.includes((el.type || "text").toLowerCase());
  }
  return false;
}

function visibleText(el: Element): string | undefined {
  // innerText respects CSS visibility; jsdom lacks it, so fall back to textContent.
  const t = (el as HTMLElement).innerText ?? el.textContent;
  return clean(t);
}

function textOfIds(doc: Document, ids: string | null): string | undefined {
  if (!ids) return undefined;
  return clean(
    ids
      .split(/\s+/)
      .map((id) => doc.getElementById(id)?.textContent ?? "")
      .join(" "),
  );
}

/** Label text without the controls inside it (a wrapping <label> would otherwise include
 *  a textarea's content or every <option> of a <select>). */
function labelText(label: Element): string | undefined {
  const copy = label.cloneNode(true) as Element;
  copy.querySelectorAll("input, select, textarea, button").forEach((n) => n.remove());
  return clean(copy.textContent);
}

function labelFor(el: Element): string | undefined {
  const labels = (el as HTMLInputElement).labels;
  if (labels && labels.length) return labelText(labels[0]);
  const wrap = el.closest("label");
  if (wrap && wrap !== el) return labelText(wrap);
  return undefined;
}

function role(el: Element): string | undefined {
  const explicit = el.getAttribute("role");
  if (explicit) return explicit;
  const tag = el.tagName.toLowerCase();
  if (tag === "input") {
    const type = ((el as HTMLInputElement).type || "text").toLowerCase();
    if (["checkbox", "radio"].includes(type)) return type;
    if (["button", "submit", "reset"].includes(type)) return "button";
    return "textbox";
  }
  return IMPLICIT_ROLE[tag];
}

/** Closest heading / dialog title that says which part of the page this is. */
function nearbyText(el: Element): string | undefined {
  let node: Element | null = el.parentElement;
  for (let depth = 0; node && depth < 8; depth++, node = node.parentElement) {
    const r = node.getAttribute("role");
    if (r === "dialog" || r === "alertdialog" || node.tagName === "DIALOG") {
      const t = clean(node.getAttribute("aria-label")) ?? textOfIds(el.ownerDocument, node.getAttribute("aria-labelledby"));
      if (t) return t;
    }
    const heading = node.querySelector("h1,h2,h3,h4,legend,[role=heading]");
    if (heading && !heading.contains(el)) {
      const t = clean(heading.textContent, 80);
      if (t) return t;
    }
  }
  return undefined;
}

function breadcrumb(doc: Document): string[] | undefined {
  const nav = doc.querySelector("nav[aria-label*='readcrumb' i], [class*='breadcrumb' i]");
  if (!nav) return undefined;
  const items = Array.from(nav.querySelectorAll("li, a"))
    .map((n) => clean(n.textContent, 40))
    .filter((t): t is string => !!t);
  const unique = [...new Set(items)].slice(0, 6);
  return unique.length ? unique : undefined;
}

const cssEscape = (v: string) =>
  typeof CSS !== "undefined" && CSS.escape ? CSS.escape(v) : v.replace(/[^\w-]/g, "\\$&");

const GENERATED_ID = /\d{3,}|[a-f0-9]{8,}|^(ember|react|radix|mui|headlessui)/i;

/** Short CSS path for debugging / re-finding the element later; not guaranteed unique. */
export function cssPath(el: Element): string {
  const parts: string[] = [];
  let node: Element | null = el;
  for (let depth = 0; node && depth < 5 && node.tagName !== "HTML"; depth++) {
    if (node.id && !GENERATED_ID.test(node.id)) {
      parts.unshift(`#${cssEscape(node.id)}`);
      break;
    }
    let part = node.tagName.toLowerCase();
    const parent: Element | null = node.parentElement;
    if (parent) {
      const same = Array.from(parent.children).filter((c) => c.tagName === node!.tagName);
      if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
    }
    parts.unshift(part);
    node = parent;
  }
  return parts.join(" > ");
}

export function describeElement(el: Element): ElementInfo {
  const doc = el.ownerDocument;
  const tag = el.tagName.toLowerCase();
  const isField = ["input", "select", "textarea"].includes(tag);
  const input = el as HTMLInputElement;

  // An icon-only button often has the meaning on an inner <img alt> or <svg><title>.
  const img = el.querySelector("img[alt]");
  const svgTitle = el.querySelector("svg title");

  const info: ElementInfo = {
    tag,
    role: role(el),
    // Never read the text of fields: for <textarea> that would be what the user typed.
    text: isField ? undefined : visibleText(el),
    aria_label: clean(el.getAttribute("aria-label")) ?? textOfIds(doc, el.getAttribute("aria-labelledby")),
    title: clean(el.getAttribute("title")) ?? clean(svgTitle?.textContent),
    placeholder: clean(el.getAttribute("placeholder")),
    name: clean(el.getAttribute("name"), 60),
    input_type: tag === "input" ? (input.type || "text").toLowerCase() : undefined,
    alt: clean(el.getAttribute("alt")) ?? clean(img?.getAttribute("alt")),
    href: tag === "a" ? (el as HTMLAnchorElement).href || undefined : undefined,
    label: isField ? labelFor(el) : undefined,
    nearby_text: nearbyText(el),
    breadcrumb: breadcrumb(doc),
    selector: cssPath(el),
  };
  // Drop empty keys to keep payloads small.
  return Object.fromEntries(Object.entries(info).filter(([, v]) => v !== undefined)) as ElementInfo;
}

export function highlightOf(el: Element, win: Window): Highlight {
  const r = el.getBoundingClientRect();
  return {
    x: Math.round(r.left),
    y: Math.round(r.top),
    width: Math.round(r.width),
    height: Math.round(r.height),
    viewport_width: win.innerWidth,
    viewport_height: win.innerHeight,
    device_pixel_ratio: win.devicePixelRatio || 1,
  };
}

/** Fields whose screenshots should be blurred and whose values are never kept. */
export const SENSITIVE_SELECTOR = [
  "input[type=password]",
  "input[autocomplete*='cc-']",
  "input[name*='card' i]",
  "input[name*='cvv' i]",
  "input[name*='ssn' i]",
  "input[name*='otp' i]",
  "[data-guide-private]",
].join(",");
