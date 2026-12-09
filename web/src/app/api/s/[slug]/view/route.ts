import { viewerHash } from "@/lib/auth";
import { sql } from "@/lib/db";
import { json, route } from "@/lib/http";

type Ctx = { params: Promise<{ slug: string }> };

/** Counts a view of a public guide, once per viewer per day. */
export const POST = route(async (_req: Request, { params }: Ctx) => {
  const slug = (await params).slug;
  const [g] = await sql<{ id: string }[]>`SELECT id FROM guides WHERE share_slug = ${slug} AND visibility = 'public'`;
  if (!g) return json({ counted: false });
  const inserted = await sql`
    INSERT INTO guide_views (guide_id, viewer_hash) VALUES (${g.id}, ${await viewerHash()})
    ON CONFLICT DO NOTHING RETURNING 1`;
  if (inserted.count) await sql`UPDATE guides SET view_count = view_count + 1 WHERE id = ${g.id}`;
  return json({ counted: inserted.count > 0 });
});
