// Calls to the AI service (services/ai) and TTS service (services/tts).
// Extension pages with host permissions are not subject to CORS, so no server CORS config is needed.

import type { GeneratedText, GuideMeta, Settings, StoredStep } from "./types";

interface GenerateResponse extends GuideMeta {
  steps: (GeneratedText & { index: number })[];
  used_fallback_for: number[];
}

function headers(s: Settings): HeadersInit {
  const h: Record<string, string> = { "content-type": "application/json" };
  if (s.serviceApiKey) h.authorization = `Bearer ${s.serviceApiKey}`;
  return h;
}

async function errorText(r: Response): Promise<string> {
  const body = await r.text().catch(() => "");
  return `${r.status} ${r.statusText}${body ? `: ${body.slice(0, 300)}` : ""}`;
}

/** Sends steps (without screenshots) and returns them with generated text attached, plus guide meta. */
export async function generateGuide(
  s: Settings,
  steps: StoredStep[],
): Promise<{ steps: StoredStep[]; meta: GuideMeta; fallbackCount: number }> {
  const body = {
    language: s.language || "English",
    app_name: s.appName || undefined,
    // Re-number by position: deleted steps leave gaps in stored indices.
    steps: steps.map((st, i) => ({
      index: i,
      action: st.action,
      timestamp_ms: st.timestamp_ms,
      url: st.url,
      page_title: st.page_title,
      element: st.element,
      value: st.value,
      key: st.key,
    })),
  };
  const r = await fetch(`${s.aiUrl.replace(/\/$/, "")}/v1/guides/generate`, {
    method: "POST",
    headers: headers(s),
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`AI service: ${await errorText(r)}`);
  const out: GenerateResponse = await r.json();

  const byIndex = new Map(out.steps.map((g) => [g.index, g]));
  const fallback = new Set(out.used_fallback_for);
  const updated = steps.map((st, i) => {
    const g = byIndex.get(i);
    if (!g) return st;
    const generated: GeneratedText = {
      title: g.title,
      description: g.description,
      narration: g.narration,
      needs_vision: g.needs_vision,
    };
    return { ...st, index: i, generated, fallback: fallback.has(i) };
  });
  const meta: GuideMeta = {
    title: out.title,
    summary: out.summary,
    intro_narration: out.intro_narration,
    outro_narration: out.outro_narration,
    model: out.model,
  };
  return { steps: updated, meta, fallbackCount: fallback.size };
}

export async function speak(s: Settings, text: string): Promise<Blob> {
  const r = await fetch(`${s.ttsUrl.replace(/\/$/, "")}/v1/tts`, {
    method: "POST",
    headers: headers(s),
    body: JSON.stringify({ text, voice: s.voice || "af_heart" }),
  });
  if (!r.ok) throw new Error(`TTS service: ${await errorText(r)}`);
  return r.blob();
}
