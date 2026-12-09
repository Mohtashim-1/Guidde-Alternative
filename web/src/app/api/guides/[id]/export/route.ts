import { authenticate, HttpError } from "@/lib/auth";
import { exportSteps, guideHtml, guidePdf, markdownZip, safeName } from "@/lib/exports";
import { getGuide, getSteps } from "@/lib/guides";
import { route } from "@/lib/http";

export const runtime = "nodejs";
export const maxDuration = 120;
type Ctx = { params: Promise<{ id: string }> };

/** GET ?format=md (zip with images) | html (single file) | pdf */
export const GET = route(async (req: Request, { params }: Ctx) => {
  const { workspaceId } = await authenticate(req);
  const g = await getGuide((await params).id, workspaceId);
  const format = new URL(req.url).searchParams.get("format") ?? "md";
  if (!["md", "html", "pdf"].includes(format)) throw new HttpError(400, "format must be md, html or pdf");
  const steps = await exportSteps(await getSteps(g.id));
  const name = safeName(g.title);

  const file =
    format === "md"
      ? { body: await markdownZip(g, steps), type: "application/zip", ext: "zip" }
      : format === "html"
        ? { body: Buffer.from(guideHtml(g, steps)), type: "text/html; charset=utf-8", ext: "html" }
        : { body: await guidePdf(g, steps), type: "application/pdf", ext: "pdf" };

  return new Response(new Uint8Array(file.body), {
    headers: {
      "content-type": file.type,
      "content-disposition": `attachment; filename="${name}.${file.ext}"`,
      "cache-control": "no-store",
    },
  });
});
