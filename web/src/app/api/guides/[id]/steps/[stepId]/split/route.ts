import { authenticate } from "@/lib/auth";
import { sql } from "@/lib/db";
import { getGuide, getStep, getSteps, j, loadClientGuide, renumber, touch } from "@/lib/guides";
import { json, route } from "@/lib/http";

type Ctx = { params: Promise<{ id: string; stepId: string }> };

/** Split a step in two: the copy goes right after it with the same screenshot and empty text.
 *  For recording steps the clip is cut in the middle. */
export const POST = route(async (req: Request, { params }: Ctx) => {
  const { id, stepId } = await params;
  const { workspaceId } = await authenticate(req);
  const g = await getGuide(id, workspaceId);
  const s = await getStep(g.id, stepId);
  const steps = await getSteps(g.id);
  const next = steps[steps.findIndex((x) => x.id === s.id) + 1];

  // Clip boundaries as the worker would compute them by default.
  const start = s.clip_start_ms ?? Math.max(0, s.timestamp_ms - 300);
  const end = s.clip_end_ms ?? (next ? Math.max(start + 600, next.timestamp_ms - 300) : start + 3000);
  const mid = Math.round((start + end) / 2);
  const hasClips = !!g.recording_key;

  await sql.begin(async (tx) => {
    // Make room right after this step.
    await tx`UPDATE steps SET position = position + 1 WHERE guide_id = ${g.id} AND position > ${s.position}`;
    await tx`
      INSERT INTO steps (guide_id, position, action, timestamp_ms, url, page_title, element, value, key, highlight,
                         screenshot_key, title, description, narration, annotations, clip_start_ms, clip_end_ms)
      VALUES (${g.id}, ${s.position + 1}, ${s.action}, ${hasClips ? mid : s.timestamp_ms}, ${s.url}, ${s.page_title},
              ${j(s.element)}::jsonb, ${s.value}, ${s.key}, ${j(s.highlight)}::jsonb, ${s.screenshot_key},
              '', '', '', ${j(s.annotations)}::jsonb, ${hasClips ? mid : null}, ${hasClips ? end : null})`;
    if (hasClips) await tx`UPDATE steps SET clip_start_ms = ${start}, clip_end_ms = ${mid}, gif_key = NULL WHERE id = ${s.id}`;
    await renumber(g.id, tx);
    await touch(g.id, tx);
  });
  return json(await loadClientGuide(g.id, workspaceId));
});
