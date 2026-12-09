import "server-only";
import { existsSync } from "node:fs";
import JSZip from "jszip";
import PDFDocument from "pdfkit";
import sharp from "sharp";
import { env } from "./env";
import { DEFAULT_ANNOTATIONS, plain } from "./guides";
import { getObjectBytes } from "./storage";
import type { GuideRow, StepRow } from "./types";

export interface ExportStep {
  n: number;
  title: string;
  description: string;
  image: Buffer | null; // annotated JPEG
}

/** Screenshot with the highlight box (and arrow) burned in, as in the video. */
export async function annotatedScreenshot(s: StepRow): Promise<Buffer | null> {
  if (!s.screenshot_key) return null;
  let bytes: Uint8Array;
  try {
    bytes = await getObjectBytes(s.screenshot_key);
  } catch {
    return null;
  }
  const img = sharp(bytes);
  const { width = 0, height = 0 } = await img.metadata();
  const ann = { ...DEFAULT_ANNOTATIONS, ...s.annotations };
  const h = s.highlight;
  if (!h || !width || s.action === "navigate" || (!ann.box && !ann.arrow) || h.width <= 0) {
    return img.jpeg({ quality: 85 }).toBuffer();
  }
  const sx = width / h.viewport_width;
  const sy = height / h.viewport_height;
  const pad = 6 * sx;
  const x = h.x * sx - pad;
  const y = h.y * sy - pad;
  const w = h.width * sx + pad * 2;
  const hh = h.height * sy + pad * 2;
  const stroke = Math.max(3, Math.round(width / 320));
  const parts: string[] = [];
  if (ann.box) {
    parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${hh}" rx="${stroke * 2}" fill="none" stroke="#f97316" stroke-width="${stroke}"/>`);
  }
  if (ann.arrow) {
    // Arrow from the lower-right towards the element (or upper-left if there's no room).
    const tipX = x + w;
    const tipY = y + hh;
    const dir = tipX + 140 * sx < width && tipY + 100 * sy < height ? 1 : -1;
    const tx = dir === 1 ? tipX : x;
    const ty = dir === 1 ? tipY : y;
    const fx = tx + dir * 120 * sx;
    const fy = ty + dir * 80 * sy;
    const a = Math.atan2(ty - fy, tx - fx);
    const head = 18 * sx;
    const p1 = `${tx - head * Math.cos(a - 0.45)},${ty - head * Math.sin(a - 0.45)}`;
    const p2 = `${tx - head * Math.cos(a + 0.45)},${ty - head * Math.sin(a + 0.45)}`;
    parts.push(
      `<line x1="${fx}" y1="${fy}" x2="${tx}" y2="${ty}" stroke="#f97316" stroke-width="${stroke + 1}" stroke-linecap="round"/>`,
      `<polygon points="${tx},${ty} ${p1} ${p2}" fill="#f97316"/>`,
    );
  }
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${parts.join("")}</svg>`);
  return img.composite([{ input: svg }]).jpeg({ quality: 85 }).toBuffer();
}

export async function exportSteps(steps: StepRow[]): Promise<ExportStep[]> {
  const out: ExportStep[] = [];
  for (const [i, s] of steps.entries()) {
    out.push({ n: i + 1, title: s.title || `Step ${i + 1}`, description: s.description, image: await annotatedScreenshot(s) });
  }
  return out;
}

export function safeName(title: string): string {
  return title.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "guide";
}

// ---------------------------------------------------------------- Markdown (.zip with images)
export async function markdownZip(g: GuideRow, steps: ExportStep[]): Promise<Buffer> {
  const zip = new JSZip();
  const lines = [`# ${plain(g.title)}`, ""];
  if (g.summary) lines.push(g.summary, "");
  for (const s of steps) {
    lines.push(`## ${s.n}. ${s.title}`, "");
    if (s.description) lines.push(s.description, "");
    if (s.image) {
      const file = `images/step-${String(s.n).padStart(2, "0")}.jpg`;
      zip.file(file, s.image);
      lines.push(`![Step ${s.n}](${file})`, "");
    }
  }
  zip.file("guide.md", lines.join("\n"));
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

// ---------------------------------------------------------------- HTML (one self-contained file)
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** Escape first, then turn **x** into <strong>x</strong>, so page text can't inject HTML. */
export const richText = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");

export function guideHtml(g: GuideRow, steps: ExportStep[]): string {
  const body = steps
    .map(
      (s) => `<section class="step">
  <h2><span class="n">${s.n}</span>${richText(s.title)}</h2>
  ${s.description ? `<p>${richText(s.description)}</p>` : ""}
  ${s.image ? `<img alt="Step ${s.n}" src="data:image/jpeg;base64,${s.image.toString("base64")}">` : ""}
</section>`,
    )
    .join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(plain(g.title))}</title>
<style>
body{font:16px/1.6 system-ui,sans-serif;color:#1f2328;max-width:860px;margin:40px auto;padding:0 20px}
h1{font-size:30px;margin:0 0 8px}.summary{color:#59636e;margin:0 0 32px}
.step{margin:0 0 40px}.step h2{font-size:19px;display:flex;gap:12px;align-items:center}
.n{flex:none;display:inline-grid;place-items:center;width:30px;height:30px;border-radius:50%;background:${esc(g.brand_color)};color:#fff;font-size:14px}
.step img{width:100%;border:1px solid #d0d7de;border-radius:10px}
</style></head><body>
<h1>${esc(plain(g.title))}</h1>
${g.summary ? `<p class="summary">${esc(g.summary)}</p>` : ""}
${body}
</body></html>`;
}

// ---------------------------------------------------------------- PDF
function findFont(bold: boolean): string | null {
  const candidates = [
    bold ? env.pdfFontPath.replace(/\.ttf$/i, "-Bold.ttf") : env.pdfFontPath,
    `/usr/share/fonts/truetype/dejavu/DejaVuSans${bold ? "-Bold" : ""}.ttf`,
    `/usr/share/fonts/truetype/noto/NotoSans-${bold ? "Bold" : "Regular"}.ttf`,
    `/usr/share/fonts/noto/NotoSans-${bold ? "Bold" : "Regular"}.ttf`,
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) ?? null;
}

export async function guidePdf(g: GuideRow, steps: ExportStep[]): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: 50, info: { Title: plain(g.title) } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((r) => doc.on("end", () => r()));

  // A Unicode TTF if available (needed for non-Latin text); Helvetica otherwise.
  const regular = findFont(false);
  const bold = findFont(true) ?? regular;
  if (regular) doc.registerFont("body", regular);
  if (bold) doc.registerFont("bold", bold);
  const fBody = regular ? "body" : "Helvetica";
  const fBold = bold ? "bold" : "Helvetica-Bold";
  const width = doc.page.width - 100;

  doc.font(fBold).fontSize(22).fillColor("#1f2328").text(plain(g.title));
  if (g.summary) doc.moveDown(0.4).font(fBody).fontSize(11).fillColor("#59636e").text(g.summary);
  doc.moveDown(1);

  for (const s of steps) {
    let imgH = 0;
    if (s.image) {
      const meta = await sharp(s.image).metadata();
      imgH = meta.width ? (width * (meta.height ?? 0)) / meta.width : 0;
    }
    // Keep a step's heading and image on the same page.
    const needed = 60 + Math.min(imgH, 420);
    if (doc.y + needed > doc.page.height - 50) doc.addPage();
    doc.font(fBold).fontSize(14).fillColor("#1f2328").text(`${s.n}. ${plain(s.title)}`);
    if (s.description) doc.moveDown(0.2).font(fBody).fontSize(10.5).fillColor("#3d444d").text(plain(s.description));
    if (s.image) {
      doc.moveDown(0.5);
      const h = Math.min(imgH, 420);
      const w = imgH > 420 ? (width * 420) / imgH : width;
      doc.image(s.image, doc.page.margins.left, doc.y, { width: w, height: h });
      doc.y += h;
    }
    doc.moveDown(1.2);
  }
  doc.end();
  await done;
  return Buffer.concat(chunks);
}
