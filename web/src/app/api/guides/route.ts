import { generateForGuide } from "@/lib/generate";
import { randomUUID } from "node:crypto";
import { authenticate, HttpError } from "@/lib/auth";
import { sql } from "@/lib/db";
import { env } from "@/lib/env";
import { j } from "@/lib/guides";
import { json, route } from "@/lib/http";
import { uploadSchema } from "@/lib/schemas";
import { isJpeg, isPng, isWebm, keys, putObject } from "@/lib/storage";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_SCREENSHOT = 8 * 1024 * 1024;
const MAX_VIDEO = 500 * 1024 * 1024;

export const GET = route(async (req: Request) => {
  const { workspaceId } = await authenticate(req);
  const folder = new URL(req.url).searchParams.get("folder");
  const rows = await sql`
    SELECT g.id, g.title, g.folder_id, g.render_status, g.visibility, g.view_count, g.updated_at,
           (SELECT count(*)::int FROM steps s WHERE s.guide_id = g.id) AS step_count
    FROM guides g
    WHERE g.workspace_id = ${workspaceId} AND (${folder}::uuid IS NULL OR g.folder_id = ${folder}::uuid)
    ORDER BY g.updated_at DESC LIMIT 200`;
  return json({ guides: rows });
});

/**
 * Upload a recording from the extension (multipart/form-data):
 *   guide              JSON matching uploadSchema
 *   screenshot:<id>    JPEG/PNG for the step with that client_id
 *   recording          optional WebM screen video (step timestamps are its timeline)
 *   camera             optional WebM webcam video (same timeline)
 */
export const POST = route(async (req: Request) => {
  const { user, workspaceId } = await authenticate(req);
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw new HttpError(400, "expected multipart/form-data");
  }
  const raw = form.get("guide");
  if (typeof raw !== "string") throw new HttpError(400, "missing 'guide' field");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HttpError(400, "'guide' must be JSON");
  }
  const input = uploadSchema.parse(parsed);
  const clientIds = new Set(input.steps.map((s) => s.client_id));
  if (clientIds.size !== input.steps.length) throw new HttpError(422, "duplicate client_id");

  const guideId = randomUUID();
  const stepIds = new Map(input.steps.map((s) => [s.client_id, randomUUID()]));

  // Upload files first; a failed upload leaves no half-created guide row behind.
  const shotKeys = new Map<string, string>();
  for (const s of input.steps) {
    const file = form.get(`screenshot:${s.client_id}`);
    if (!(file instanceof File)) continue;
    if (file.size > MAX_SCREENSHOT) throw new HttpError(413, "screenshot too large");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!isJpeg(bytes) && !isPng(bytes)) throw new HttpError(415, "screenshots must be JPEG or PNG");
    const key = keys.screenshot(guideId, stepIds.get(s.client_id)!);
    await putObject(key, bytes, isPng(bytes) ? "image/png" : "image/jpeg");
    shotKeys.set(s.client_id, key);
  }
  const videoKeys: Record<"recording" | "camera", string | null> = { recording: null, camera: null };
  for (const field of ["recording", "camera"] as const) {
    const file = form.get(field);
    if (!(file instanceof File) || file.size === 0) continue;
    if (file.size > MAX_VIDEO) throw new HttpError(413, `${field} too large`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!isWebm(bytes)) throw new HttpError(415, `${field} must be WebM`);
    const key = field === "recording" ? keys.recording(guideId) : keys.camera(guideId);
    await putObject(key, bytes, "video/webm");
    videoKeys[field] = key;
  }

  const meta = input.meta;
  await sql.begin(async (tx) => {
    await tx`
      INSERT INTO guides (id, workspace_id, created_by, title, summary, intro_narration, outro_narration,
                          language, voice, app_name, recording_key, camera_key, recording_has_audio, audio_source)
      VALUES (${guideId}, ${workspaceId}, ${user.id},
              ${meta?.title || input.title || "Untitled guide"}, ${meta?.summary ?? ""},
              ${meta?.intro_narration ?? ""}, ${meta?.outro_narration ?? ""},
              ${input.language || "English"}, ${input.voice || "af_heart"}, ${input.app_name ?? ""},
              ${videoKeys.recording}, ${videoKeys.camera}, ${!!(videoKeys.recording && input.recording_has_audio)},
              ${videoKeys.recording && input.recording_has_audio ? "mic" : "ai"})`;
    for (const [i, s] of input.steps.entries()) {
      await tx`
        INSERT INTO steps (id, guide_id, position, action, timestamp_ms, url, page_title, element, value, key,
                           highlight, screenshot_key, title, description, narration, needs_vision, fallback)
        VALUES (${stepIds.get(s.client_id)!}, ${guideId}, ${i}, ${s.action}, ${s.timestamp_ms}, ${s.url}, ${s.page_title},
                ${j(s.element)}::jsonb, ${s.value ?? null}, ${s.key ?? null}, ${j(s.highlight ?? null)}::jsonb,
                ${shotKeys.get(s.client_id) ?? null}, ${s.generated?.title ?? ""}, ${s.generated?.description ?? ""},
                ${s.generated?.narration ?? ""}, ${s.generated?.needs_vision ?? false}, ${s.fallback ?? false})`;
    }
  });

  // Recorded straight from the extension (no text yet): write it now, so the editor opens with
  // titles and narration ready for the voiceover. If the AI service is down the guide still uploads.
  let generated = false;
  if (!input.steps.some((s) => s.generated?.title || s.generated?.narration)) {
    try {
      await generateForGuide({ id: guideId, language: input.language || "English", app_name: input.app_name ?? "" });
      generated = true;
    } catch (e) {
      console.warn(`[upload] AI text generation failed for ${guideId}:`, e);
    }
  }

  return json({ id: guideId, url: `${env.appUrl}/guides/${guideId}`, generated }, 201);
});
