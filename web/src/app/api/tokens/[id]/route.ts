import { authenticate, HttpError } from "@/lib/auth";
import { sql } from "@/lib/db";
import { json, route } from "@/lib/http";

type Ctx = { params: Promise<{ id: string }> };

export const DELETE = route(async (req: Request, { params }: Ctx) => {
  const { user } = await authenticate(req);
  const id = (await params).id;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "token not found");
  const r = await sql`DELETE FROM api_tokens WHERE id = ${id} AND user_id = ${user.id}`;
  if (!r.count) throw new HttpError(404, "token not found");
  return json({ ok: true });
});
