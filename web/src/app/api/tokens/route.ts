import { authenticate, HttpError, newToken, sha256 } from "@/lib/auth";
import { sql } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { tokenSchema } from "@/lib/schemas";

export const GET = route(async (req: Request) => {
  const { user } = await authenticate(req);
  const tokens = await sql`SELECT id, name, last_used_at, created_at FROM api_tokens WHERE user_id = ${user.id} ORDER BY created_at DESC`;
  return json({ tokens });
});

/** Creates an extension token. The plain token is returned once and only its hash is stored. */
export const POST = route(async (req: Request) => {
  const ctx = await authenticate(req);
  if (ctx.via !== "session") throw new HttpError(403, "sign in to the web app to create tokens");
  const { name } = tokenSchema.parse(await body(req));
  const token = newToken("gt_");
  const [row] = await sql`
    INSERT INTO api_tokens (user_id, workspace_id, name, token_hash) VALUES (${ctx.user.id}, ${ctx.workspaceId}, ${name}, ${sha256(token)})
    RETURNING id, name, created_at`;
  return json({ ...row, token }, 201);
});
