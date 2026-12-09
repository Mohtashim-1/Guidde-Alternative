import { authenticate, HttpError } from "@/lib/auth";
import { sql } from "@/lib/db";
import { getGuide, loadClientGuide } from "@/lib/guides";
import { body, json, route } from "@/lib/http";
import { guidePatchSchema } from "@/lib/schemas";
import { deletePrefix, keys } from "@/lib/storage";

type Ctx = { params: Promise<{ id: string }> };

export const GET = route(async (req: Request, { params }: Ctx) => {
  const { workspaceId } = await authenticate(req);
  return json(await loadClientGuide((await params).id, workspaceId));
});

export const PATCH = route(async (req: Request, { params }: Ctx) => {
  const { workspaceId } = await authenticate(req);
  const g = await getGuide((await params).id, workspaceId);
  const patch = guidePatchSchema.parse(await body(req));
  if (patch.folder_id) {
    const [f] = await sql`SELECT 1 FROM folders WHERE id = ${patch.folder_id} AND workspace_id = ${workspaceId}`;
    if (!f) throw new HttpError(404, "folder not found");
  }
  const entries = Object.entries(patch);
  if (entries.length) {
    await sql`UPDATE guides SET ${sql(patch as Record<string, unknown>, ...entries.map(([k]) => k))}, updated_at = now() WHERE id = ${g.id}`;
  }
  return json(await loadClientGuide(g.id, workspaceId));
});

export const DELETE = route(async (req: Request, { params }: Ctx) => {
  const { workspaceId } = await authenticate(req);
  const g = await getGuide((await params).id, workspaceId);
  await sql`DELETE FROM guides WHERE id = ${g.id}`;
  await deletePrefix(keys.prefix(g.id)).catch((e) => console.error("[storage] cleanup failed", e));
  return json({ ok: true });
});
