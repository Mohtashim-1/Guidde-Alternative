import "server-only";
import { HttpError } from "./auth";
import { env } from "./env";

// Calls to services/ai and services/tts. Keys stay on the server.

function headers(): Record<string, string> {
  const h: Record<string, string> = { "content-type": "application/json" };
  if (env.serviceApiKey) h.authorization = `Bearer ${env.serviceApiKey}`;
  return h;
}

export interface AiStepIn {
  index: number;
  action: string;
  timestamp_ms: number;
  url: string;
  page_title: string;
  element: Record<string, unknown>;
  value: string | null;
  key: string | null;
}
export interface AiStepOut {
  index: number;
  title: string;
  description: string;
  narration: string;
  needs_vision: boolean;
}
export interface AiGuideOut {
  title: string;
  summary: string;
  intro_narration: string;
  outro_narration: string;
  steps: AiStepOut[];
  model: string;
  used_fallback_for: number[];
}

export async function generateGuideText(input: {
  steps: AiStepIn[];
  language: string;
  app_name?: string;
}): Promise<AiGuideOut> {
  let r: Response;
  try {
    r = await fetch(`${env.aiUrl}/v1/guides/generate`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ ...input, app_name: input.app_name || undefined }),
      signal: AbortSignal.timeout(300_000),
    });
  } catch {
    throw new HttpError(502, "AI service unreachable");
  }
  if (!r.ok) throw new HttpError(502, `AI service error ${r.status}`);
  return r.json();
}

export async function synthesize(text: string, voice: string): Promise<Response> {
  let r: Response;
  try {
    r = await fetch(`${env.ttsUrl}/v1/tts`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ text, voice }),
      signal: AbortSignal.timeout(120_000),
    });
  } catch {
    throw new HttpError(502, "TTS service unreachable");
  }
  if (!r.ok) throw new HttpError(r.status === 422 ? 422 : 502, `TTS service error ${r.status}`);
  return r;
}
