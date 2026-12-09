import { AppShell } from "@/components/AppShell";
import { Dashboard, type GuideCard } from "@/components/Dashboard";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { signedUrl } from "@/lib/storage";
import type { FolderRow } from "@/lib/types";

export const dynamic = "force-dynamic";
export const metadata = { title: "Your guides" };

export default async function Home() {
  const { user, workspaceId } = await requireUser();
  const folders = await sql<FolderRow[]>`SELECT id, name FROM folders WHERE workspace_id = ${workspaceId} ORDER BY name`;
  const rows = await sql<
    {
      id: string;
      title: string;
      folder_id: string | null;
      render_status: string;
      visibility: string;
      view_count: number;
      updated_at: Date;
      step_count: number;
      thumb_key: string | null;
    }[]
  >`
    SELECT g.id, g.title, g.folder_id, g.render_status, g.visibility, g.view_count, g.updated_at,
           (SELECT count(*)::int FROM steps s WHERE s.guide_id = g.id) AS step_count,
           COALESCE(g.thumbnail_key,
                    (SELECT s.screenshot_key FROM steps s WHERE s.guide_id = g.id AND s.screenshot_key IS NOT NULL
                     ORDER BY s.position LIMIT 1)) AS thumb_key
    FROM guides g WHERE g.workspace_id = ${workspaceId}
    ORDER BY g.updated_at DESC LIMIT 500`;
  const guides: GuideCard[] = await Promise.all(
    rows.map(async ({ thumb_key, updated_at, ...r }) => ({
      ...r,
      updated_at: new Date(updated_at).toISOString(),
      thumb_url: await signedUrl(thumb_key),
    })),
  );
  return (
    <AppShell user={user}>
      <Dashboard initialFolders={folders} initialGuides={guides} />
    </AppShell>
  );
}
