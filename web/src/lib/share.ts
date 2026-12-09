import "server-only";
import { currentUser } from "./auth";
import { sql } from "./db";
import { getSteps, toClientStep } from "./guides";
import { signedUrl } from "./storage";
import type { ClientStep, GuideRow } from "./types";

export interface SharedGuide {
  guide: GuideRow;
  steps: ClientStep[];
  videoUrl: string | null;
  posterUrl: string | null;
  isMember: boolean;
}

/** Public guides for everyone; private ones only for members of the guide's workspace. */
export async function loadShared(slug: string): Promise<SharedGuide | null> {
  if (!/^[0-9a-f]{6,64}$/i.test(slug)) return null;
  const [g] = await sql<GuideRow[]>`SELECT * FROM guides WHERE share_slug = ${slug}`;
  if (!g) return null;
  const me = await currentUser();
  const isMember = !!me && me.workspaceId === g.workspace_id;
  if (g.visibility !== "public" && !isMember) return null;
  const steps = await Promise.all((await getSteps(g.id)).map(toClientStep));
  return {
    guide: g,
    steps,
    videoUrl: g.render_status === "ready" ? await signedUrl(g.video_key, { expiresIn: 6 * 3600 }) : null,
    posterUrl: await signedUrl(g.thumbnail_key, { expiresIn: 6 * 3600 }),
    isMember,
  };
}
