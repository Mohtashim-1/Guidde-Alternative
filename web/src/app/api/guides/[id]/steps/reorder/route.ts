import { authenticate, HttpError } from "@/lib/auth";
import { sql } from "@/lib/db";
import { getGuide, getSteps, loadClientGuide, touch } from "@/lib/guides";
import { body, json, route } from "@/lib/http";
import { reorderSchema } from "@/lib/schemas";

type Ctx = { params: Promise<{ id: string }> };

/** Body {step_ids: [...]} with every step of the guide exactly once, in the new order. */
export const POST = route(async (req: Request, { params }: Ctx) => {
  const { workspaceId } = await authenticate(req);
  const g = await getGuide((await params).id, workspaceId);
  const { step_ids } = reorderSchema.parse(await body(req));
  const current = new Set((await getSteps(g.id)).map((s) => s.id));
  if (step_ids.length !== current.size || new Set(step_ids).size !== step_ids.length || !step_ids.every((id) => current.has(id))) {
    throw new HttpError(422, "step_ids must list every step of the guide exactly once");
  }
  await sql.begin(async (tx) => {
    for (const [i, id] of step_ids.entries()) await tx`UPDATE steps SET position = ${i} WHERE id = ${id}`;
    await touch(g.id, tx);
  });
  return json(await loadClientGuide(g.id, workspaceId));
});
