import { notFound } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { Editor } from "@/components/Editor";
import { HttpError, requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { loadClientGuide } from "@/lib/guides";
import type { FolderRow } from "@/lib/types";

export const dynamic = "force-dynamic";
export const metadata = { title: "Edit guide" };

export default async function GuidePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { user, workspaceId } = await requireUser(`/guides/${id}`);
  let guide;
  try {
    guide = await loadClientGuide(id, workspaceId);
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) notFound();
    throw e;
  }
  const folders = await sql<FolderRow[]>`SELECT id, name FROM folders WHERE workspace_id = ${workspaceId} ORDER BY name`;
  return (
    <AppShell user={user}>
      <Editor initial={guide} folders={folders} />
    </AppShell>
  );
}
