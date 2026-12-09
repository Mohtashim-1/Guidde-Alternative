// Tiny DOM builder. Text always goes through textContent: recorded page text is untrusted
// and must never be parsed as HTML inside the extension's own pages.

type Props = Record<string, string | boolean | number | EventListener | undefined>;
type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v as EventListener);
    else if (k === "text") el.textContent = String(v);
    else if (k in el && k !== "list") (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, String(v));
  }
  for (const c of children) if (c) el.append(c);
  return el;
}

export function send<T>(msg: unknown): Promise<T> {
  return chrome.runtime.sendMessage(msg);
}

/** Drop false/null children so they can be passed to replaceChildren(). */
export function nodes(...xs: Child[]): (Node | string)[] {
  return xs.filter((x): x is Node | string => !!x);
}
