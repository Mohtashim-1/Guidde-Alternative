import Link from "next/link";
import { notFound } from "next/navigation";
import { Logo } from "@/components/AppShell";
import { Player } from "@/components/Player";
import { Screenshot } from "@/components/Screenshot";
import { loadShared } from "@/lib/share";

export const dynamic = "force-dynamic";
const plain = (s: string) => s.replace(/\*\*(.+?)\*\*/g, "$1");

/** Bold UI labels without parsing HTML: split on **...** and render <strong> elements. */
function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*\*.+?\*\*)/g).map((part, i) =>
        part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : <span key={i}>{part}</span>,
      )}
    </>
  );
}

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
          {isMember && <Link href={`/guides/${guide.id}`}>Edit guide</Link>}
        </div>
      </header>
      <main className="share">
        <div style={{ display: "grid", gap: 8 }}>
          <h1 style={{ fontSize: 30 }}>{plain(guide.title)}</h1>
          {guide.summary && <p className="muted" style={{ margin: 0 }}>{guide.summary}</p>}
          {guide.visibility === "private" && <span className="badge warn" style={{ justifySelf: "start" }}>Private: only your workspace can see this</span>}
        </div>
        <Player slug={slug} videoUrl={videoUrl} posterUrl={posterUrl} chapters={guide.chapters ?? []} countView={guide.visibility === "public" && !isMember} />
        <section style={{ display: "grid", gap: 32 }}>
          {steps.map((s, i) => (
            <article key={s.id} className="written-step">
              <h2 style={{ fontSize: 19, display: "flex", gap: 12, alignItems: "center" }}>
                <span className="num">{i + 1}</span>
                <span><Rich text={s.title || `Step ${i + 1}`} /></span>
              </h2>
              {s.description && <p style={{ margin: 0 }}><Rich text={s.description} /></p>}
              {s.screenshot_url && (
                <div className="panel" style={{ overflow: "hidden" }}>
                  <Screenshot step={s} alt={`Step ${i + 1}: ${plain(s.title)}`} />
                </div>
              )}
            </article>
          ))}
        </section>
      </main>
    </>
  );
}
