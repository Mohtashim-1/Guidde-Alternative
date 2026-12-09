import { authenticate } from "@/lib/auth";
import { generateForGuide } from "@/lib/generate";
import { getGuide, loadClientGuide } from "@/lib/guides";
import { json, route } from "@/lib/http";
import { generateSchema } from "@/lib/schemas";

export const maxDuration = 300;
type Ctx = { params: Promise<{ id: string }> };

/** Write step text (and guide title/summary/narration) with the AI service.
 *  Body {step_ids?: [...]} regenerates only those steps and leaves guide text alone. */
export const POST = route(async (req: Request, { params }: Ctx) => {
  const { workspaceId } = await authenticate(req);
  const g = await getGuide((await params).id, workspaceId);
  const { step_ids } = generateSchema.parse(await req.json().catch(() => ({})));
  const out = await generateForGuide(g, step_ids?.length ? new Set(step_ids) : null);
  return json({ guide: await loadClientGuide(g.id, workspaceId), model: out.model, fallback_count: out.fallbackCount });
});
