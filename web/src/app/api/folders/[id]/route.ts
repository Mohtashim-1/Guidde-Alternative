import { authenticate, HttpError } from "@/lib/auth";
import { sql } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { folderSchema } from "@/lib/schemas";

type Ctx = { params: Promise<{ id: string }> };
const uuid = (id: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "folder not found");
  return id;
};

export const PATCH = route(async (req: Request, { params }: Ctx) => {
  const { workspaceId } = await authenticate(req);
  const { name } = folderSchema.parse(await body(req));
  const [f] = await sql`UPDATE folders SET name = ${name} WHERE id = ${uuid((await params).id)} AND workspace_id = ${workspaceId} RETURNING id, name`;
  if (!f) throw new HttpError(404, "folder not found");
  return json(f);
});

/** Guides in the folder are kept and move back to "All guides". */
export const DELETE = route(async (req: Request, { params }: Ctx) => {
  const { workspaceId } = await authenticate(req);
  const r = await sql`DELETE FROM folders WHERE id = ${uuid((await params).id)} AND workspace_id = ${workspaceId}`;
  if (!r.count) throw new HttpError(404, "folder not found");
  return json({ ok: true });
});
