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

// ---- Web workspace (web/) ------------------------------------------------------------------

const base = (s: Settings) => s.workspaceUrl.replace(/\/$/, "");

/** Checks the workspace URL + extension token. Returns the signed-in user's email. */
export async function checkWorkspace(s: Settings): Promise<string> {
  const r = await fetch(`${base(s)}/api/me`, { headers: { authorization: `Bearer ${s.workspaceToken}` } });
  if (!r.ok) throw new Error(r.status === 401 ? "The token was not accepted" : `Workspace: ${await errorText(r)}`);
  const body = await r.json();
  return body.user?.email ?? "connected";
}

function dataUrlToBlob(url: string): Blob {
  const [head, b64] = url.split(",", 2);
  const mime = /data:([^;]+)/.exec(head)?.[1] ?? "image/jpeg";
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export interface UploadInput {
  steps: StoredStep[];
  meta: GuideMeta | null;
  recording: Blob | null;
  camera: Blob | null;
  recordingHasAudio: boolean;
}

/** Uploads the recording to the workspace. Resolves with the editor URL of the new guide. */
export function uploadGuide(s: Settings, input: UploadInput, onProgress: (fraction: number) => void): Promise<string> {
  const form = new FormData();
  const guide = {
    app_name: s.appName || undefined,
    language: s.language || undefined,
    voice: s.voice || undefined,
    recording_has_audio: !!input.recording && input.recordingHasAudio,
    meta: input.meta
      ? {
          title: input.meta.title,
          summary: input.meta.summary,
          intro_narration: input.meta.intro_narration,
          outro_narration: input.meta.outro_narration,
        }
      : null,
    steps: input.steps.map((st) => ({
      client_id: st.id,
      action: st.action,
      timestamp_ms: Math.round(st.timestamp_ms),
      url: st.url,
      page_title: st.page_title,
      element: st.element,
      value: st.value,
      key: st.key,
      highlight: st.highlight,
      generated: st.generated,
      fallback: st.fallback,
    })),
  };
  form.append("guide", JSON.stringify(guide));
  for (const st of input.steps) {
    if (st.screenshot) form.append(`screenshot:${st.id}`, dataUrlToBlob(st.screenshot), `${st.id}.jpg`);
  }
  if (input.recording) form.append("recording", input.recording, "recording.webm");
  if (input.camera) form.append("camera", input.camera, "camera.webm");

  // XHR rather than fetch: fetch has no upload progress.
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${base(s)}/api/guides`);
    xhr.setRequestHeader("authorization", `Bearer ${s.workspaceToken}`);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onerror = () => reject(new Error(`Could not reach the workspace at ${base(s)}`));
    xhr.onload = () => {
      let body: { url?: string; id?: string; error?: string } = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* non-JSON error page */
      }
      if (xhr.status >= 200 && xhr.status < 300 && body.id) {
        resolve(`${base(s)}/guides/${body.id}`); // the URL the user can reach, not the server's APP_URL
      } else {
        reject(new Error(`Upload failed (${xhr.status}): ${body.error ?? xhr.responseText.slice(0, 200)}`));
      }
    };
    xhr.send(form);
  });
}
