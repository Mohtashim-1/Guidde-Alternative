"use client";

import { useEffect, useRef, useState } from "react";
import type { Chapter } from "@/lib/types";
import { plain } from "./Rich";

const fmt = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;

/** Hosted player: video + clickable chapters that follow playback; counts one view per viewer per day. */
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
  const [current, setCurrent] = useState(-1);
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (countView) fetch(`/api/s/${slug}/view`, { method: "POST" }).catch(() => {});
  }, [slug, countView]);

  if (!videoUrl) {
    return embed ? (
      <div style={{ color: "#ddd", display: "grid", placeItems: "center" }}>The video for this guide isn&apos;t ready yet.</div>
    ) : null;
  }
  const onTime = () => {
    const t = (ref.current?.currentTime ?? 0) * 1000;
    let idx = -1;
    chapters.forEach((c, i) => {
      if (t >= c.start_ms) idx = i;
    });
    if (idx !== current) {
      setCurrent(idx);
      const strip = navRef.current;
      const el = strip?.children[idx] as HTMLElement | undefined;
      if (el && strip) strip.scrollTo({ left: el.offsetLeft - 8, behavior: "smooth" });
    }
  };
  if (embed) return <video ref={ref} src={videoUrl} poster={posterUrl ?? undefined} controls preload="metadata" playsInline />;
  return (
    <div className="player">
      <video ref={ref} className="video" src={videoUrl} poster={posterUrl ?? undefined} controls preload="metadata" playsInline onTimeUpdate={onTime} onSeeked={onTime} />
      {chapters.length > 0 && (
        <nav className="chapters" aria-label="Chapters" ref={navRef}>
          {chapters.map((c, i) => (
            <button
              key={c.step_id + i}
              className={`chapter ${i === current ? "on" : ""}`}
              onClick={() => {
                if (!ref.current) return;
                ref.current.currentTime = c.start_ms / 1000;
                ref.current.play();
              }}
            >
              <span className="t">
                {i + 1} · {fmt(c.start_ms)}
              </span>
              <span>{plain(c.title)}</span>
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
