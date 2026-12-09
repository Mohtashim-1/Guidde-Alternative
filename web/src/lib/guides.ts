import "server-only";
import type postgres from "postgres";
import type { TransactionSql } from "postgres";
import { HttpError } from "./auth";
import { sql } from "./db";
import { env } from "./env";
import { signedUrl } from "./storage";
import type { Annotations, ClientGuide, ClientStep, GuideRow, StepRow } from "./types";

/** A jsonb parameter (SQL NULL for null/undefined). Don't JSON.stringify: postgres.js v4 would
 *  then store a JSON *string* instead of an object. */
export const j = (v: unknown) => (v == null ? null : sql.json(v as postgres.JSONValue));

/** The pool or an open transaction. */
type Db = typeof sql | TransactionSql;

export const DEFAULT_ANNOTATIONS: Annotations = { box: true, arrow: false, ripple: true, zoom: true };

export async function getGuide(id: string, workspaceId: string): Promise<GuideRow> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "guide not found");
  const [g] = await sql<GuideRow[]>`SELECT * FROM guides WHERE id = ${id} AND workspace_id = ${workspaceId}`;
  if (!g) throw new HttpError(404, "guide not found");
  return g;
}

export async function getSteps(guideId: string): Promise<StepRow[]> {
  return sql<StepRow[]>`SELECT * FROM steps WHERE guide_id = ${guideId} ORDER BY position, created_at`;
}

export async function getStep(guideId: string, stepId: string): Promise<StepRow> {
  if (!/^[0-9a-f-]{36}$/i.test(stepId)) throw new HttpError(404, "step not found");
  const [s] = await sql<StepRow[]>`SELECT * FROM steps WHERE id = ${stepId} AND guide_id = ${guideId}`;
  if (!s) throw new HttpError(404, "step not found");
  return s;
}

/** Positions back to 0..n-1 in current order. */
export async function renumber(guideId: string, tx: Db = sql): Promise<void> {
  await tx`
    UPDATE steps s SET position = o.rn - 1
    FROM (SELECT id, row_number() OVER (ORDER BY position, created_at) AS rn FROM steps WHERE guide_id = ${guideId}) o
    WHERE s.id = o.id`;
}

export async function touch(guideId: string, tx: Db = sql): Promise<void> {
  await tx`UPDATE guides SET updated_at = now() WHERE id = ${guideId}`;
}

export const shareUrl = (g: Pick<GuideRow, "share_slug">) => `${env.appUrl}/s/${g.share_slug}`;
export const embedUrl = (g: Pick<GuideRow, "share_slug">) => `${env.appUrl}/embed/${g.share_slug}`;

export function embedCode(g: Pick<GuideRow, "share_slug" | "title">): string {
  const title = g.title.replace(/[<>"&]/g, "");
  return `<div style="position:relative;padding-bottom:56.25%;height:0"><iframe src="${embedUrl(g)}" title="${title}" style="position:absolute;inset:0;width:100%;height:100%;border:0" allow="fullscreen" allowfullscreen></iframe></div>`;
}

function safeFile(name: string): string {
  return name.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "guide";
}

export async function toClientStep(s: StepRow): Promise<ClientStep> {
  return {
    id: s.id,
    position: s.position,
    action: s.action,
    timestamp_ms: s.timestamp_ms,
    url: s.url,
    page_title: s.page_title,
    element: s.element,
    value: s.value,
    key: s.key,
    highlight: s.highlight,
    title: s.title,
    description: s.description,
    narration: s.narration,
    needs_vision: s.needs_vision,
    fallback: s.fallback,
    annotations: { ...DEFAULT_ANNOTATIONS, ...s.annotations },
    duration_ms: s.duration_ms,
    clip_start_ms: s.clip_start_ms,
    clip_end_ms: s.clip_end_ms,
    screenshot_url: await signedUrl(s.screenshot_key),
    gif_url: await signedUrl(s.gif_key, { download: `step-${s.position + 1}.gif` }),
  };
}

export async function toClientGuide(g: GuideRow, steps: StepRow[]): Promise<ClientGuide> {
  return {
    id: g.id,
    folder_id: g.folder_id,
    title: g.title,
    summary: g.summary,
    intro_narration: g.intro_narration,
    outro_narration: g.outro_narration,
    language: g.language,
    voice: g.voice,
    app_name: g.app_name,
    intro_slide: g.intro_slide,
    outro_slide: g.outro_slide,
    audio_source: g.audio_source,
    use_recording: g.use_recording,
    show_camera: g.show_camera,
    brand_color: g.brand_color,
    has_recording: !!g.recording_key,
    has_camera: !!g.camera_key,
    recording_has_audio: g.recording_has_audio,
    render_status: g.render_status,
    render_error: g.render_error,
    rendered_at: g.rendered_at ? new Date(g.rendered_at).toISOString() : null,
    video_url: await signedUrl(g.video_key),
    video_download_url: await signedUrl(g.video_key, { download: `${safeFile(g.title)}.mp4` }),
    video_duration_ms: g.video_duration_ms,
    chapters: g.chapters ?? [],
    visibility: g.visibility,
    share_url: shareUrl(g),
    embed_code: embedCode(g),
    view_count: g.view_count,
    updated_at: new Date(g.updated_at).toISOString(),
    steps: await Promise.all(steps.map(toClientStep)),
  };
}

export async function loadClientGuide(id: string, workspaceId: string): Promise<ClientGuide> {
  const g = await getGuide(id, workspaceId);
  return toClientGuide(g, await getSteps(g.id));
}

export async function enqueueRender(guideId: string, kind: "video" | "gifs"): Promise<void> {
  await sql.begin(async (tx) => {
    // Don't stack duplicate jobs of the same kind.
    await tx`DELETE FROM render_jobs WHERE guide_id = ${guideId} AND kind = ${kind} AND status = 'queued'`;
    await tx`INSERT INTO render_jobs (guide_id, kind) VALUES (${guideId}, ${kind})`;
    if (kind === "video") await tx`UPDATE guides SET render_status = 'queued', render_error = NULL WHERE id = ${guideId}`;
  });
}

/** Plain text for speech, PDFs and video captions: drop **markdown** markers. */
export const plain = (s: string) => s.replace(/\*\*(.+?)\*\*/g, "$1").replace(/[*_`#]/g, "");
