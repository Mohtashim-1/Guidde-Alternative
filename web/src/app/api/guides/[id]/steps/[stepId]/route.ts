import { authenticate } from "@/lib/auth";
import { sql } from "@/lib/db";
import { getGuide, getStep, j, renumber, toClientStep, touch } from "@/lib/guides";
import { body, json, route } from "@/lib/http";
import { stepPatchSchema } from "@/lib/schemas";

type Ctx = { params: Promise<{ id: string; stepId: string }> };

export const PATCH = route(async (req: Request, { params }: Ctx) => {
  const { id, stepId } = await params;
  const { workspaceId } = await authenticate(req);
  const g = await getGuide(id, workspaceId);
  const s = await getStep(g.id, stepId);
  const patch = stepPatchSchema.parse(await body(req));
  const { annotations, ...rest } = patch;
  const cols = Object.keys(rest);
  if (cols.length) await sql`UPDATE steps SET ${sql(rest as Record<string, unknown>, ...cols)} WHERE id = ${s.id}`;
  if (annotations) await sql`UPDATE steps SET annotations = ${j(annotations)}::jsonb WHERE id = ${s.id}`;
  await touch(g.id);
  return json(await toClientStep(await getStep(g.id, s.id)));
});

export const DELETE = route(async (req: Request, { params }: Ctx) => {
  const { id, stepId } = await params;
  const { workspaceId } = await authenticate(req);
  const g = await getGuide(id, workspaceId);
  const s = await getStep(g.id, stepId);
  await sql.begin(async (tx) => {
    await tx`DELETE FROM steps WHERE id = ${s.id}`;
    await renumber(g.id, tx);
    await touch(g.id, tx);
  });
  // The screenshot object is left in storage; it's removed with the guide.
  return json({ ok: true });
});
