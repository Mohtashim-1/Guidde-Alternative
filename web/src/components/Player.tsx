"use client";

import { useEffect, useRef } from "react";
import type { Chapter } from "@/lib/types";

const fmt = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;

/** Hosted player: video + clickable chapters; counts one view per viewer per day. */
export function Player({
  slug,
  videoUrl,
  posterUrl,
  chapters,
  countView,
  embed = false,
}: {
  slug: string;
  videoUrl: string | null;
  posterUrl: string | null;
  chapters: Chapter[];
  countView: boolean;
  embed?: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (countView) fetch(`/api/s/${slug}/view`, { method: "POST" }).catch(() => {});
  }, [slug, countView]);

  if (!videoUrl) {
    return embed ? (
      <div style={{ color: "#ddd", display: "grid", placeItems: "center" }}>The video for this guide isn&apos;t ready yet.</div>
    ) : null;
  }
  return (
    <>
      <video ref={ref} className={embed ? undefined : "video"} src={videoUrl} poster={posterUrl ?? undefined} controls preload="metadata" playsInline />
      {!embed && chapters.length > 0 && (
        <nav className="panel section chapters" aria-label="Chapters">
          {chapters.map((c, i) => (
            <button
              key={c.step_id + i}
              className="chapter"
              onClick={() => {
                if (!ref.current) return;
                ref.current.currentTime = c.start_ms / 1000;
                ref.current.play();
              }}
            >
              <span className="t">{fmt(c.start_ms)}</span>
              <span>
                {i + 1}. {c.title.replace(/\*\*(.+?)\*\*/g, "$1")}
              </span>
            </button>
          ))}
        </nav>
      )}
    </>
  );
}
