import { authenticate } from "@/lib/auth";
import { sql } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { folderSchema } from "@/lib/schemas";

export const GET = route(async (req: Request) => {
  const { workspaceId } = await authenticate(req);
  return json({ folders: await sql`SELECT id, name FROM folders WHERE workspace_id = ${workspaceId} ORDER BY name` });
});

export const POST = route(async (req: Request) => {
  const { workspaceId } = await authenticate(req);
  const { name } = folderSchema.parse(await body(req));
  const [f] = await sql`INSERT INTO folders (workspace_id, name) VALUES (${workspaceId}, ${name}) RETURNING id, name`;
  return json(f, 201);
});
