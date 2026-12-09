import { notFound } from "next/navigation";
import { Player } from "@/components/Player";
import { loadShared } from "@/lib/share";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false } };

/** Minimal player for <iframe> embeds (framing allowed in next.config headers). */
export default async function EmbedPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const shared = await loadShared(slug);
  if (!shared || shared.guide.visibility !== "public") notFound();
  const { guide, videoUrl, posterUrl } = shared;
  return (
    <div className="embed">
      <Player slug={slug} videoUrl={videoUrl} posterUrl={posterUrl} chapters={[]} countView embed />
      <div className="embed-bar">
        <span>{guide.title.replace(/\*\*(.+?)\*\*/g, "$1")}</span>
        <a href={`/s/${slug}`} target="_blank" rel="noreferrer">Open step-by-step guide ↗</a>
      </div>
    </div>
  );
}
