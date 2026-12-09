import "server-only";
import { sql } from "./db";
import { getSteps } from "./guides";
import { generateGuideText } from "./services";
import type { GuideRow } from "./types";

/** Writes step text (and, unless `only` is given, the guide title/summary/narration) with the AI service. */
export async function generateForGuide(
  g: Pick<GuideRow, "id" | "language" | "app_name">,
  only: Set<string> | null = null,
): Promise<{ model?: string; fallbackCount: number }> {
  const all = await getSteps(g.id);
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
  return { model: out.model, fallbackCount: fallback.size };
}
