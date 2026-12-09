import Link from "next/link";
import { notFound } from "next/navigation";
import { Logo } from "@/components/AppShell";
import { Player } from "@/components/Player";
import { plain, Rich } from "@/components/Rich";
import { Screenshot } from "@/components/Screenshot";
import { loadShared } from "@/lib/share";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const shared = await loadShared((await params).slug);
  if (!shared) return { title: "Not found" };
  return { title: plain(shared.guide.title), description: shared.guide.summary, robots: { index: false } };
}

export default async function SharePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const shared = await loadShared(slug);
  if (!shared) notFound();
  const { guide, steps, videoUrl, posterUrl, isMember } = shared;
  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <Logo />
          <span style={{ flex: 1 }} />
          {isMember && (
            <Link className="btn small" href={`/guides/${guide.id}`}>
              ✎ Edit guide
            </Link>
          )}
        </div>
      </header>
      <main className="share">
        <div className="share-hero">
          {guide.visibility === "private" && (
            <span className="badge warn" style={{ justifySelf: "start" }}>
              🔒 Private: only your workspace can see this
            </span>
          )}
          <h1>{plain(guide.title)}</h1>
          {guide.summary && <p className="muted">{guide.summary}</p>}
          <span className="faint" style={{ fontSize: 14 }}>{steps.length} steps</span>
        </div>
        <Player slug={slug} videoUrl={videoUrl} posterUrl={posterUrl} chapters={guide.chapters ?? []} countView={guide.visibility === "public" && !isMember} />
        <section className="written">
          {steps.map((s, i) => (
            <article key={s.id} className="written-step">
              <h2>
                <span className="num">{i + 1}</span>
                <span>
                  <Rich text={s.title || `Step ${i + 1}`} />
                </span>
              </h2>
              {s.description && (
                <p>
                  <Rich text={s.description} />
                </p>
              )}
              {s.screenshot_url && (
                <div className="canvas">
                  <Screenshot step={s} alt={`Step ${i + 1}: ${plain(s.title)}`} />
                </div>
              )}
            </article>
          ))}
        </section>
        <footer className="share-foot">Made with Guides</footer>
      </main>
    </>
  );
}
