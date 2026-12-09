import { authenticate, HttpError } from "@/lib/auth";
import { sql } from "@/lib/db";
import { enqueueRender, getGuide } from "@/lib/guides";
import { json, route } from "@/lib/http";
import { renderSchema } from "@/lib/schemas";

type Ctx = { params: Promise<{ id: string }> };

/** Queue an MP4 render ({kind:"video"}) or per-step GIFs ({kind:"gifs"}); the worker picks it up. */
export const POST = route(async (req: Request, { params }: Ctx) => {
  const { workspaceId } = await authenticate(req);
  const g = await getGuide((await params).id, workspaceId);
  const { kind } = renderSchema.parse(await req.json().catch(() => ({})));
  const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM steps WHERE guide_id = ${g.id}`;
  if (!n) throw new HttpError(422, "guide has no steps");
  await enqueueRender(g.id, kind);
  return json({ queued: kind }, 202);
});

/** Poll render state. */
export const GET = route(async (req: Request, { params }: Ctx) => {
  const { workspaceId } = await authenticate(req);
  const g = await getGuide((await params).id, workspaceId);
  const jobs = await sql`
    SELECT kind, status, error, created_at, finished_at FROM render_jobs
    WHERE guide_id = ${g.id} ORDER BY created_at DESC LIMIT 5`;
  return json({ render_status: g.render_status, render_error: g.render_error, jobs });
});
