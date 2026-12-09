import { authenticate } from "@/lib/auth";
import { sql } from "@/lib/db";
import { getGuide, getSteps, loadClientGuide } from "@/lib/guides";
import { json, route } from "@/lib/http";
import { generateSchema } from "@/lib/schemas";
import { generateGuideText } from "@/lib/services";

export const maxDuration = 300;
type Ctx = { params: Promise<{ id: string }> };

/** Write step text (and guide title/summary/narration) with the AI service.
 *  Body {step_ids?: [...]} regenerates only those steps and leaves guide text alone. */
export const POST = route(async (req: Request, { params }: Ctx) => {
  const { workspaceId } = await authenticate(req);
  const g = await getGuide((await params).id, workspaceId);
  const { step_ids } = generateSchema.parse(await req.json().catch(() => ({})));
  const all = await getSteps(g.id);
  const only = step_ids?.length ? new Set(step_ids) : null;
  // Send every step so the model has context, then keep only the requested ones.
  const out = await generateGuideText({
    language: g.language,
    app_name: g.app_name,
    steps: all.map((s, i) => ({
      index: i,
      action: s.action,
      timestamp_ms: s.timestamp_ms,
      url: s.url,
      page_title: s.page_title,
      element: s.element,
      value: s.value,
      key: s.key,
    })),
  });
  const fallback = new Set(out.used_fallback_for);
  await sql.begin(async (tx) => {
    for (const gs of out.steps) {
      const s = all[gs.index];
      if (!s || (only && !only.has(s.id))) continue;
      await tx`
        UPDATE steps SET title = ${gs.title}, description = ${gs.description}, narration = ${gs.narration},
                         needs_vision = ${gs.needs_vision}, fallback = ${fallback.has(gs.index)}
        WHERE id = ${s.id}`;
    }
    if (!only) {
      await tx`
        UPDATE guides SET title = ${out.title}, summary = ${out.summary}, intro_narration = ${out.intro_narration},
                          outro_narration = ${out.outro_narration}, updated_at = now()
        WHERE id = ${g.id}`;
    } else {
      await tx`UPDATE guides SET updated_at = now() WHERE id = ${g.id}`;
    }
  });
  return json({ guide: await loadClientGuide(g.id, workspaceId), model: out.model, fallback_count: fallback.size });
});
