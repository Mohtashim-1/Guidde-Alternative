import { authenticate, HttpError } from "@/lib/auth";
import { sql } from "@/lib/db";
import { getGuide, getStep, getSteps, loadClientGuide, renumber, touch } from "@/lib/guides";
import { json, route } from "@/lib/http";

type Ctx = { params: Promise<{ id: string; stepId: string }> };

const join = (a: string, b: string, sep = " ") => [a.trim(), b.trim()].filter(Boolean).join(sep);

/** Merge this step with the next one: keeps this step's screenshot, joins the text,
 *  and extends the recording clip to cover both. */
export const POST = route(async (req: Request, { params }: Ctx) => {
  const { id, stepId } = await params;
  const { workspaceId } = await authenticate(req);
  const g = await getGuide(id, workspaceId);
  const a = await getStep(g.id, stepId);
  const steps = await getSteps(g.id);
  const b = steps[steps.findIndex((s) => s.id === a.id) + 1];
  if (!b) throw new HttpError(422, "this is the last step; nothing to merge with");

  const lower = (t: string) => (t ? t[0].toLowerCase() + t.slice(1) : t);
  await sql.begin(async (tx) => {
    await tx`
      UPDATE steps SET
        title = ${a.title && b.title ? `${a.title}, then ${lower(b.title)}` : a.title || b.title},
        description = ${join(a.description, b.description)},
        narration = ${join(a.narration, b.narration)},
        duration_ms = NULL,
        clip_end_ms = ${b.clip_end_ms},
        gif_key = NULL
      WHERE id = ${a.id}`;
    await tx`DELETE FROM steps WHERE id = ${b.id}`;
    await renumber(g.id, tx);
    await touch(g.id, tx);
  });
  return json(await loadClientGuide(g.id, workspaceId));
});
