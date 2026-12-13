"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Annotations, ClientGuide, ClientStep, FolderRow } from "@/lib/types";
import { VOICES } from "@/lib/types";
import { api } from "./api";
import { plain } from "./Rich";
import { autosize, RichField } from "./RichField";
import { Screenshot } from "./Screenshot";
import { Icon, type IconName } from "./Icon";
import { ThemeToggle } from "./ThemeToggle";

type GuidePatch = Partial<
  Pick<
    ClientGuide,
    | "title"
    | "summary"
    | "intro_narration"
    | "outro_narration"
    | "language"
    | "voice"
    | "app_name"
    | "intro_slide"
    | "outro_slide"
    | "audio_source"
    | "use_recording"
    | "show_camera"
    | "brand_color"
    | "visibility"
    | "folder_id"
  >
>;
type StepPatch = Partial<Pick<ClientStep, "title" | "description" | "narration" | "annotations" | "duration_ms" | "clip_start_ms" | "clip_end_ms">>;
type Tab = "video" | "share" | "export" | "details";

const secs = (ms: number | null) => (ms == null ? "" : String(Math.round(ms / 100) / 10));
const toMs = (v: string) => (v.trim() === "" ? null : Math.max(0, Math.round(parseFloat(v) * 1000)) || 0);
const fmtTime = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;

function rawDescription(s: ClientStep): string {
  const e = s.element as Record<string, string>;
  const name = e.label ?? e.aria_label ?? e.text ?? e.title ?? e.placeholder ?? e.alt ?? e.name;
  if (s.action === "navigate") return `Recorded: opened ${s.page_title || s.url}`;
  return `Recorded: ${s.action} ${name ? `"${name}"` : `unlabeled ${e.tag ?? "element"}`}${s.action === "select" && s.value ? ` → ${s.value}` : ""}`;
}

/** Textarea that grows with its content. */
function AutoText(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (ref.current) autosize(ref.current);
  }, [props.value]);
  return <textarea ref={ref} rows={1} {...props} />;
}

const ANNOTATIONS: { key: keyof Annotations; icon: IconName; label: string; hint: string }[] = [
  { key: "box", icon: "box", label: "Highlight", hint: "Box around the clicked element" },
  { key: "arrow", icon: "arrow", label: "Arrow", hint: "Arrow pointing at the element" },
  { key: "ripple", icon: "click", label: "Click", hint: "Click animation in the video" },
  { key: "zoom", icon: "zoom", label: "Zoom", hint: "Zoom in on the element in the video" },
];

export function Editor({ initial, folders }: { initial: ClientGuide; folders: FolderRow[] }) {
  const [guide, setGuide] = useState(initial);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [gifsPending, setGifsPending] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(initial.steps[0]?.id ?? null);
  const [tab, setTab] = useState<Tab>("video");
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const pending = useRef(0);
  const audio = useRef<HTMLAudioElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const chaptersRef = useRef<HTMLDivElement | null>(null);
  const [chapterIdx, setChapterIdx] = useState(-1);
  const docRef = useRef<HTMLDivElement | null>(null);

  const recordingMode = guide.has_recording && guide.use_recording;
  const say = (text: string, error = false) => setToast({ text, error });

  useEffect(() => {
    if (!toast || toast.error) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  // ------------------------------------------------------------ saving
  const save = useCallback((key: string, fn: () => Promise<unknown>, delay = 600) => {
    const t = timers.current.get(key);
    if (t) clearTimeout(t);
    setSaveState("saving");
    timers.current.set(
      key,
      setTimeout(async () => {
        timers.current.delete(key);
        pending.current++;
        try {
          await fn();
          pending.current--;
          if (!pending.current && !timers.current.size) setSaveState("saved");
        } catch (e) {
          pending.current--;
          setSaveState("error");
          setToast({ text: (e as Error).message, error: true });
        }
      }, delay),
    );
  }, []);

  const patchGuide = (patch: GuidePatch, delay = 600) => {
    setGuide((g) => ({ ...g, ...patch }));
    save(`g:${Object.keys(patch).join(",")}`, () => api(`/api/guides/${guide.id}`, "PATCH", patch), delay);
  };

  const patchStep = (id: string, patch: StepPatch, delay = 600) => {
    setGuide((g) => ({ ...g, steps: g.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));
    save(`s:${id}:${Object.keys(patch).join(",")}`, () => api(`/api/guides/${guide.id}/steps/${id}`, "PATCH", patch), delay);
  };

  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => {
      if (timers.current.size || pending.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, []);

  // Highlight the step that is in view, in the rail.
  useEffect(() => {
    const root = docRef.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => {
        const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (vis) setActiveId((vis.target as HTMLElement).dataset.stepId ?? null);
      },
      { root, rootMargin: "-20% 0px -60% 0px" },
    );
    root.querySelectorAll("[data-step-id]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [guide.steps.length]);

  // Keep the active step visible in the rail (long guides scroll far past the window).
  const railRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const rail = railRef.current;
    const item = activeId ? rail?.querySelector<HTMLElement>(`[data-rail-id="${CSS.escape(activeId)}"]`) : null;
    if (!rail || !item) return;
    const top = item.offsetTop;
    if (top < rail.scrollTop + 40 || top + item.offsetHeight > rail.scrollTop + rail.clientHeight - 20)
      rail.scrollTo({ top: top - rail.clientHeight / 3, behavior: "smooth" });
  }, [activeId]);

  const goTo = (id: string) => {
    setActiveId(id);
    document.getElementById(`step-${id}`)?.scrollIntoView({ block: "start" });
  };

  async function act<T>(label: string, fn: () => Promise<T>, done?: (r: T) => void) {
    setBusy(label);
    try {
      const r = await fn();
      done?.(r);
    } catch (e) {
      say((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  }

  const applyServerSteps = (g: ClientGuide) => setGuide((cur) => ({ ...cur, steps: g.steps, updated_at: g.updated_at }));

  // ------------------------------------------------------------ render polling
  const rendering = guide.render_status === "queued" || guide.render_status === "rendering";
  useEffect(() => {
    if (!rendering && !gifsPending) return;
    const t = setInterval(async () => {
      try {
        const r = await api<{ render_status: ClientGuide["render_status"]; render_error: string | null; jobs: { kind: string; status: string }[] }>(
          `/api/guides/${guide.id}/render`,
        );
        const gifJob = r.jobs.find((j) => j.kind === "gifs");
        const gifsDone = gifsPending && gifJob && (gifJob.status === "done" || gifJob.status === "failed");
        if (r.render_status !== guide.render_status || gifsDone) {
          const fresh = await api<ClientGuide>(`/api/guides/${guide.id}`);
          setGuide((cur) => ({
            ...cur,
            render_status: fresh.render_status,
            render_error: fresh.render_error,
            rendered_at: fresh.rendered_at,
            video_url: fresh.video_url,
            video_download_url: fresh.video_download_url,
            video_duration_ms: fresh.video_duration_ms,
            chapters: fresh.chapters,
            steps: cur.steps.map((s) => ({ ...s, gif_url: fresh.steps.find((f) => f.id === s.id)?.gif_url ?? s.gif_url })),
          }));
          if (fresh.render_status === "ready" && guide.render_status !== "ready") say("Your video is ready.");
          if (gifsDone) {
            setGifsPending(false);
            say(gifJob.status === "done" ? "GIFs are ready. Download them from the Export tab." : "GIF export failed.", gifJob.status !== "done");
          }
        }
      } catch {
        /* keep polling */
      }
    }, 3000);
    return () => clearInterval(t);
  }, [rendering, gifsPending, guide.id, guide.render_status]);

  // ------------------------------------------------------------ actions
  async function runGenerate(stepIds?: string[]) {
    setBusy(stepIds ? `rewrite:${stepIds[0]}` : "generate");
    try {
      const r = await api<{ guide: ClientGuide; model: string; fallback_count: number }>(
        `/api/guides/${guide.id}/generate`,
        "POST",
        stepIds ? { step_ids: stepIds } : {},
      );
      if (stepIds) applyServerSteps(r.guide);
      else setGuide(r.guide);
      say(r.fallback_count ? `Done. ${r.fallback_count} step(s) used template text because the AI failed on them.` : "Text rewritten with AI.");
    } catch (e) {
      say((e as Error).message, true);
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  }

  const render = (kind: "video" | "gifs") =>
    act(kind, () => api(`/api/guides/${guide.id}/render`, "POST", { kind }), () => {
      if (kind === "video") setGuide((g) => ({ ...g, render_status: "queued", render_error: null }));
      else {
        setGifsPending(true);
        say("Making GIFs…");
      }
    });

  const reorder = (ids: string[]) => {
    const byId = new Map(guide.steps.map((s) => [s.id, s]));
    setGuide((g) => ({ ...g, steps: ids.map((id, i) => ({ ...byId.get(id)!, position: i })) }));
    act("reorder", () => api<ClientGuide>(`/api/guides/${guide.id}/steps/reorder`, "POST", { step_ids: ids }), applyServerSteps);
  };

  const move = (id: string, delta: number) => {
    const ids = guide.steps.map((s) => s.id);
    const i = ids.indexOf(id);
    const j = i + delta;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    reorder(ids);
  };

  const drop = (targetId: string) => {
    if (!dragId || dragId === targetId) return;
    const ids = guide.steps.map((s) => s.id).filter((x) => x !== dragId);
    const after = guide.steps.findIndex((s) => s.id === dragId) < guide.steps.findIndex((s) => s.id === targetId);
    ids.splice(ids.indexOf(targetId) + (after ? 1 : 0), 0, dragId);
    reorder(ids);
  };

  const stepOp = (op: "merge" | "split", id: string) =>
    act(`${op}:${id}`, () => api<ClientGuide>(`/api/guides/${guide.id}/steps/${id}/${op}`, "POST"), (g) => {
      applyServerSteps(g);
      say(op === "merge" ? "Steps merged." : "Step split in two.");
    });

  const deleteStep = (id: string) =>
    act(`delete:${id}`, () => api(`/api/guides/${guide.id}/steps/${id}`, "DELETE"), () => {
      setGuide((g) => ({ ...g, steps: g.steps.filter((s) => s.id !== id).map((s, i) => ({ ...s, position: i })) }));
      setConfirm(null);
    });

  async function speak(key: string, text: string) {
    if (!text.trim()) return say("Nothing to read yet.", true);
    if (busy === `playing:${key}`) {
      audio.current?.pause();
      setBusy(null);
      return;
    }
    audio.current?.pause();
    setBusy(`voice:${key}`);
    try {
      const r = await fetch("/api/tts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: plain(text), voice: guide.voice }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "Voiceover failed");
      audio.current = new Audio(URL.createObjectURL(await r.blob()));
      audio.current.onended = () => setBusy((b) => (b === `playing:${key}` ? null : b));
      await audio.current.play();
      setBusy(`playing:${key}`);
    } catch (e) {
      setBusy(null);
      say((e as Error).message, true);
    }
  }

  const copy = async (text: string, what: string) => {
    await navigator.clipboard.writeText(text);
    say(`${what} copied.`);
  };

  // Highlight the chapter that is playing and keep it visible in the strip.
  const onVideoTime = () => {
    const t = (videoRef.current?.currentTime ?? 0) * 1000;
    let idx = -1;
    guide.chapters.forEach((c, i) => {
      if (t >= c.start_ms) idx = i;
    });
    if (idx === chapterIdx) return;
    setChapterIdx(idx);
    const el = chaptersRef.current?.children[idx] as HTMLElement | undefined;
    const strip = chaptersRef.current;
    if (el && strip) strip.scrollTo({ left: el.offsetLeft - 8, behavior: "smooth" });
  };

  const seek = (ms: number) => {
    if (videoRef.current) {
      videoRef.current.currentTime = ms / 1000;
      videoRef.current.play();
    }
  };

  const hasText = guide.steps.some((s) => s.title.trim());
  const working = !!busy && !busy.startsWith("playing:");
  const voiceBtn = (key: string, text: string) =>
    busy === `voice:${key}` ? "…" : busy === `playing:${key}` ? <Icon name="stop" size={14} /> : <Icon name="play" size={14} />;

  // ------------------------------------------------------------ UI
  return (
    <div className="ed">
      <header className="ed-head">
        <Link href="/" className="btn back-btn" aria-label="All guides" title="All guides">
          <Icon name="back" size={18} />
          <span>Guides</span>
        </Link>
        <span className="head-sep" aria-hidden />
        <input className="title-input" aria-label="Guide title" value={guide.title} onChange={(e) => patchGuide({ title: e.target.value })} />
        <span className="saved" aria-live="polite">
          {saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved" : saveState === "error" ? "Not saved" : ""}
        </span>
        <span style={{ flex: 1 }} />
        <ThemeToggle />
        <button className="soft" disabled={working} onClick={() => setTab("share")}>
          Share
        </button>
        <button className="primary" disabled={rendering || working || !guide.steps.length} onClick={() => { setTab("video"); render("video"); }}>
          {rendering ? "Rendering…" : guide.video_url ? <><Icon name="refresh" size={15} /> Re-render video</> : <><Icon name="play" size={13} /> Make video</>}
        </button>
      </header>

      <div className="ed-body">
        {/* ---------------- step rail */}
        <nav className="ed-rail" aria-label="Steps" ref={railRef}>
          <div className="rail-label">
            <span>Steps</span>
            <span>{guide.steps.length}</span>
          </div>
          {guide.intro_slide && (
            <button className="rail-item rail-slide" onClick={() => document.getElementById("intro")?.scrollIntoView()}>
              <span className="rail-num"><Icon name="video" size={14} /></span>
              <span className="rail-thumb" style={{ background: guide.brand_color }}>Intro</span>
            </button>
          )}
          {guide.steps.map((s, i) => (
            <button
              key={s.id}
              data-rail-id={s.id}
              aria-current={activeId === s.id ? "step" : undefined}
              className={`rail-item ${activeId === s.id ? "on" : ""} ${dragId === s.id ? "dragging" : ""} ${overId === s.id && dragId !== s.id ? "drop-target" : ""}`}
              draggable
              onClick={() => goTo(s.id)}
              onDragStart={(e) => {
                setDragId(s.id);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragEnd={() => {
                setDragId(null);
                setOverId(null);
              }}
              onDragOver={(e) => {
                if (!dragId) return;
                e.preventDefault();
                setOverId(s.id);
              }}
              onDragLeave={() => setOverId((o) => (o === s.id ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                drop(s.id);
                setDragId(null);
                setOverId(null);
              }}
              title="Click to jump · drag to reorder"
            >
              <span className="rail-num">{i + 1}</span>
              <span>
                <span className="rail-thumb" style={s.screenshot_url ? { backgroundImage: `url("${s.screenshot_url}")` } : undefined}>
                  {!s.screenshot_url && "No image"}
                </span>
                <span className="rail-title">{plain(s.title) || rawDescription(s).replace("Recorded: ", "")}</span>
              </span>
            </button>
          ))}
          {guide.outro_slide && (
            <button className="rail-item rail-slide" onClick={() => document.getElementById("outro")?.scrollIntoView()}>
              <span className="rail-num"><Icon name="video" size={14} /></span>
              <span className="rail-thumb" style={{ background: guide.brand_color }}>Outro</span>
            </button>
          )}
        </nav>

        {/* ---------------- document */}
        <main className="ed-doc" ref={docRef}>
          <div className="doc">
            <div className="doc-intro">
              <AutoText
                className="summary"
                aria-label="Summary"
                placeholder="Add a short summary of what this guide shows…"
                value={guide.summary}
                onChange={(e) => patchGuide({ summary: e.target.value })}
              />
              <div className="doc-toolbar">
                {hasText && confirm !== "generate" ? (
                  <button className="soft small" disabled={working} onClick={() => setConfirm("generate")}>
                    <Icon name="sparkles" size={14} /> Rewrite all with AI
                  </button>
                ) : (
                  <button className="primary small" disabled={working} onClick={() => runGenerate()}>
                    {busy === "generate" ? "Writing…" : hasText ? "Replace all text?" : <><Icon name="sparkles" size={14} /> Write steps with AI</>}
                  </button>
                )}
                {confirm === "generate" && (
                  <button className="small ghost" onClick={() => setConfirm(null)}>
                    Cancel
                  </button>
                )}
                <span className="faint" style={{ fontSize: 13 }}>
                  Click any text to edit it. Wrap words in **double stars** to make them bold.
                </span>
              </div>
            </div>

            {guide.video_url && guide.render_status === "ready" && (
              <section className="panel doc-step" style={{ gap: 12 }}>
                <div className="spread">
                  <h3 className="card-head"><Icon name="video" size={17} /> Video</h3>
                  {guide.video_duration_ms && <span className="badge">{fmtTime(guide.video_duration_ms)}</span>}
                </div>
                <video ref={videoRef} className="video" src={guide.video_url} controls preload="metadata" onTimeUpdate={onVideoTime} onSeeked={onVideoTime} />
                {guide.chapters.length > 0 && (
                  <div className="chapters" ref={chaptersRef} aria-label="Chapters">
                    {guide.chapters.map((c, i) => (
                      <button key={c.step_id + i} className={`chapter ${i === chapterIdx ? "on" : ""}`} aria-current={i === chapterIdx ? "step" : undefined} onClick={() => seek(c.start_ms)}>
                        <span className="t">{i + 1} · {fmtTime(c.start_ms)}</span>
                        <span>{plain(c.title)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            )}

            {guide.intro_slide && (
              <section id="intro" className="panel slide-card">
                <div className="slide-head">
                  <span className="slide-chip" style={{ background: guide.brand_color }}>Intro slide</span>
                  <span className="faint" style={{ fontSize: 13 }}>Shown with the title before step 1</span>
                </div>
                <div className="voice">
                  <span className="voice-ico"><Icon name="mic" size={15} /></span>
                  <div>
                    <div className="voice-label">Voiceover</div>
                    <AutoText aria-label="Intro narration" value={guide.intro_narration} onChange={(e) => patchGuide({ intro_narration: e.target.value })} />
                  </div>
                  <button className="icon-btn" title="Listen" onClick={() => speak("intro", guide.intro_narration)}>
                    {voiceBtn("intro", guide.intro_narration)}
                  </button>
                </div>
              </section>
            )}

            {guide.steps.map((s, i) => {
              const ann = s.annotations;
              const setAnn = (k: keyof Annotations) => patchStep(s.id, { annotations: { ...ann, [k]: !ann[k] } }, 0);
              return (
                <article
                  key={s.id}
                  id={`step-${s.id}`}
                  data-step-id={s.id}
                  data-testid="step"
                  className={`panel doc-step ${activeId === s.id ? "on" : ""}`}
                  onFocus={() => setActiveId(s.id)}
                >
                  <div className="doc-step-head">
                    <span className="num">{i + 1}</span>
                    <RichField
                      variant="title"
                      label={`step ${i + 1} title`}
                      placeholder="Step title"
                      value={s.title}
                      onChange={(v) => patchStep(s.id, { title: v })}
                    />
                    <div className="step-tools">
                      <button className="icon-btn" title="Move up" disabled={i === 0 || working} aria-label="Move up" onClick={() => move(s.id, -1)}>
                        <Icon name="up" size={16} />
                      </button>
                      <button className="icon-btn" title="Move down" disabled={i === guide.steps.length - 1 || working} aria-label="Move down" onClick={() => move(s.id, 1)}>
                        <Icon name="down" size={16} />
                      </button>
                      <button className="icon-btn" title="Rewrite this step with AI" disabled={working} onClick={() => runGenerate([s.id])}>
                        {busy === `rewrite:${s.id}` ? "…" : <Icon name="sparkles" size={16} />}
                      </button>
                      <button className="icon-btn" title="Split into two steps" disabled={working} aria-label="Split into two steps" onClick={() => stepOp("split", s.id)}>
                        <Icon name="split" size={16} />
                      </button>
                      <button className="icon-btn" title="Merge with next step" disabled={working || i === guide.steps.length - 1} aria-label="Merge with next step" onClick={() => stepOp("merge", s.id)}>
                        <Icon name="merge" size={16} />
                      </button>
                      {confirm === `delete:${s.id}` ? (
                        <button className="small danger-solid" onClick={() => deleteStep(s.id)} onBlur={() => setConfirm(null)} autoFocus>
                          Delete?
                        </button>
                      ) : (
                        <button className="icon-btn danger" title="Delete step" disabled={working} aria-label="Delete step" onClick={() => setConfirm(`delete:${s.id}`)}>
                          <Icon name="trash" size={16} />
                        </button>
                      )}
                    </div>
                  </div>

                  <RichField
                    variant="desc"
                    multiline
                    label={`step ${i + 1} note`}
                    placeholder="Add a note for this step (shown in the written guide)…"
                    value={s.description}
                    onChange={(v) => patchStep(s.id, { description: v })}
                  />

                  <div className="canvas">
                    <Screenshot step={s} />
                  </div>

                  <div className="voice">
                    <span className="voice-ico"><Icon name="mic" size={15} /></span>
                    <div>
                      <div className="voice-label">Voiceover</div>
                      <AutoText
                        aria-label={`Step ${i + 1} narration`}
                        placeholder="What the voice says during this step…"
                        value={s.narration}
                        onChange={(e) => patchStep(s.id, { narration: e.target.value })}
                      />
                    </div>
                    <button className="icon-btn" title="Listen" onClick={() => speak(s.id, s.narration)}>
                      {voiceBtn(s.id, s.narration)}
                    </button>
                  </div>

                  <div className="step-foot">
                    <div className="pills">
                      {ANNOTATIONS.map((a) => (
                        <button key={a.key} className={`pill-toggle ${ann[a.key] ? "on" : ""}`} title={a.hint} aria-pressed={ann[a.key]} onClick={() => setAnn(a.key)}>
                          <Icon name={a.icon} size={14} /> {a.label}
                        </button>
                      ))}
                    </div>
                    {recordingMode ? (
                      <div className="timing">
                        Clip
                        <input type="number" step="0.1" min="0" placeholder="start" aria-label="Clip start (s)" defaultValue={secs(s.clip_start_ms)} onBlur={(e) => patchStep(s.id, { clip_start_ms: toMs(e.target.value) }, 0)} />
                        –
                        <input type="number" step="0.1" min="0" placeholder="end" aria-label="Clip end (s)" defaultValue={secs(s.clip_end_ms)} onBlur={(e) => patchStep(s.id, { clip_end_ms: toMs(e.target.value) }, 0)} />s
                      </div>
                    ) : (
                      <div className="timing">
                        Duration
                        <input type="number" step="0.5" min="0.5" placeholder="auto" aria-label="Duration (s)" defaultValue={secs(s.duration_ms)} onBlur={(e) => patchStep(s.id, { duration_ms: toMs(e.target.value) }, 0)} />s
                      </div>
                    )}
                  </div>
                  <div className="spread">
                    <span className="raw">{rawDescription(s)}</span>
                    <span className="row">
                      {s.needs_vision && <span className="badge warn">Check: unlabeled element</span>}
                      {s.fallback && <span className="badge warn">Template text</span>}
                    </span>
                  </div>
                </article>
              );
            })}

            {guide.steps.length === 0 && <div className="panel empty-state">This guide has no steps.</div>}

            {guide.outro_slide && (
              <section id="outro" className="panel slide-card">
                <div className="slide-head">
                  <span className="slide-chip" style={{ background: guide.brand_color }}>Outro slide</span>
                  <span className="faint" style={{ fontSize: 13 }}>Closes the video</span>
                </div>
                <div className="voice">
                  <span className="voice-ico"><Icon name="mic" size={15} /></span>
                  <div>
                    <div className="voice-label">Voiceover</div>
                    <AutoText aria-label="Outro narration" value={guide.outro_narration} onChange={(e) => patchGuide({ outro_narration: e.target.value })} />
                  </div>
                  <button className="icon-btn" title="Listen" onClick={() => speak("outro", guide.outro_narration)}>
                    {voiceBtn("outro", guide.outro_narration)}
                  </button>
                </div>
              </section>
            )}
          </div>
        </main>

        {/* ---------------- side panel */}
        <aside className="ed-side">
          <div className="tabs" role="tablist">
            {(["video", "share", "export", "details"] as Tab[]).map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} className={`tab ${tab === t ? "on" : ""}`} onClick={() => setTab(t)}>
                {t[0].toUpperCase() + t.slice(1)}
              </button>
            ))}
          </div>

          {tab === "video" && (
            <div className="side-body">
              <div className="render-box">
                {rendering ? (
                  <>
                    <strong>{guide.render_status === "queued" ? "Waiting for the renderer…" : "Rendering your video…"}</strong>
                    <div className="progress"><span /></div>
                    <span className="muted" style={{ fontSize: 13 }}>About a few seconds per step. You can keep editing.</span>
                  </>
                ) : (
                  <>
                    <strong>{guide.video_url ? "Video ready" : "Turn this guide into a video"}</strong>
                    <span className="muted" style={{ fontSize: 13 }}>
                      {guide.video_url
                        ? "Edits are not in the video until you render again."
                        : "Narrated with the voice below, with highlights, zoom and chapters."}
                    </span>
                    <button className="primary big" disabled={working || !guide.steps.length} onClick={() => render("video")}>
                      {guide.video_url ? <><Icon name="refresh" size={16} /> Render again</> : <><Icon name="play" size={14} /> Make video</>}
                    </button>
                    {guide.video_download_url && guide.render_status === "ready" && (
                      <a className="btn" href={guide.video_download_url}>
                        <Icon name="download" size={16} /> Download MP4
                      </a>
                    )}
                  </>
                )}
                {guide.render_status === "failed" && <p className="error">Render failed: {guide.render_error}</p>}
              </div>

              <div className="side-section">
                <h4>Voice</h4>
                <label className="field">
                  Audio
                  <select value={guide.audio_source} onChange={(e) => patchGuide({ audio_source: e.target.value as ClientGuide["audio_source"] }, 0)}>
                    <option value="ai">AI voiceover</option>
                    <option value="mic" disabled={!guide.recording_has_audio}>
                      My recorded voice{guide.recording_has_audio ? "" : " (no mic in recording)"}
                    </option>
                    <option value="none">No audio</option>
                  </select>
                </label>
                {guide.audio_source === "ai" && (
                  <label className="field">
                    AI voice
                    <div className="row" style={{ flexWrap: "nowrap" }}>
                      <select value={guide.voice} onChange={(e) => patchGuide({ voice: e.target.value }, 0)}>
                        {VOICES.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                      <button
                        className="icon-btn"
                        title="Preview voice"
                        onClick={() => speak("sample", guide.steps[0]?.narration || guide.intro_narration || "Hi! This is how your guide will sound.")}
                      >
                        {voiceBtn("sample", "")}
                      </button>
                    </div>
                  </label>
                )}
              </div>

              <div className="side-section">
                <h4>Slides</h4>
                <label className="switch">
                  Intro slide
                  <input type="checkbox" checked={guide.intro_slide} onChange={(e) => patchGuide({ intro_slide: e.target.checked }, 0)} />
                </label>
                <label className="switch">
                  Outro slide
                  <input type="checkbox" checked={guide.outro_slide} onChange={(e) => patchGuide({ outro_slide: e.target.checked }, 0)} />
                </label>
                <label className="switch">
                  Brand colour
                  <span className="swatch" style={{ background: guide.brand_color }}>
                    <input type="color" aria-label="Brand colour" value={guide.brand_color} onChange={(e) => patchGuide({ brand_color: e.target.value }, 300)} />
                  </span>
                </label>
              </div>

              {(guide.has_recording || guide.has_camera) && (
                <div className="side-section">
                  <h4>Recording</h4>
                  {guide.has_recording && (
                    <label className="switch">
                      Use screen recording
                      <input type="checkbox" checked={guide.use_recording} onChange={(e) => patchGuide({ use_recording: e.target.checked }, 0)} />
                    </label>
                  )}
                  {guide.has_camera && (
                    <label className="switch">
                      Webcam bubble
                      <input type="checkbox" checked={guide.show_camera} onChange={(e) => patchGuide({ show_camera: e.target.checked }, 0)} />
                    </label>
                  )}
                  <span className="faint" style={{ fontSize: 12 }}>Off = the video is built from the step screenshots.</span>
                </div>
              )}
            </div>
          )}

          {tab === "share" && (
            <div className="side-body">
              <div className="side-section">
                <label className="switch">
                  <span>
                    <strong>Public link</strong>
                    <br />
                    <span className="muted" style={{ fontSize: 13 }}>Anyone with the link can watch</span>
                  </span>
                  <input type="checkbox" checked={guide.visibility === "public"} onChange={(e) => patchGuide({ visibility: e.target.checked ? "public" : "private" }, 0)} />
                </label>
                {guide.visibility === "public" ? (
                  <>
                    <div className="share-link">
                      <input readOnly value={guide.share_url} aria-label="Share link" onFocus={(e) => e.target.select()} />
                      <button className="primary small" onClick={() => copy(guide.share_url, "Link")}>
                        Copy
                      </button>
                    </div>
                    <div className="row">
                      <a className="btn small" href={guide.share_url} target="_blank" rel="noreferrer">
                        Open <Icon name="external" size={13} />
                      </a>
                      <span className="badge info">
                        {guide.view_count} view{guide.view_count === 1 ? "" : "s"}
                      </span>
                    </div>
                  </>
                ) : (
                  <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                    Private: only people in your workspace can open it.
                  </p>
                )}
              </div>
              {guide.visibility === "public" && (
                <div className="side-section">
                  <h4>Embed</h4>
                  <span className="muted" style={{ fontSize: 13 }}>Paste into Notion, Confluence, a help center or any web page.</span>
                  <div className="codebox">{guide.embed_code}</div>
                  <button className="small" style={{ justifySelf: "start" }} onClick={() => copy(guide.embed_code, "Embed code")}>
                    Copy embed code
                  </button>
                </div>
              )}
            </div>
          )}

          {tab === "export" && (
            <div className="side-body">
              <div className="side-section">
                <h4>Written guide</h4>
                <div className="export-grid">
                  <a className="btn" href={`/api/guides/${guide.id}/export?format=pdf`}>
                    <span className="ico"><Icon name="file" size={22} /></span>PDF<small>Print-ready</small>
                  </a>
                  <a className="btn" href={`/api/guides/${guide.id}/export?format=html`}>
                    <span className="ico"><Icon name="globe" size={22} /></span>Web page<small>One HTML file</small>
                  </a>
                  <a className="btn" href={`/api/guides/${guide.id}/export?format=md`}>
                    <span className="ico"><Icon name="code" size={22} /></span>Markdown<small>Zip with images</small>
                  </a>
                  {guide.video_download_url && guide.render_status === "ready" ? (
                    <a className="btn" href={guide.video_download_url}>
                      <span className="ico"><Icon name="video" size={22} /></span>MP4<small>The video</small>
                    </a>
                  ) : (
                    <button disabled title="Make the video first">
                      <span className="ico"><Icon name="video" size={22} /></span>MP4<small>Make video first</small>
                    </button>
                  )}
                </div>
              </div>
              <div className="side-section">
                <h4>GIFs</h4>
                <span className="muted" style={{ fontSize: 13 }}>An animated GIF for each step, with the highlight.</span>
                <button className="small" style={{ justifySelf: "start" }} disabled={working || gifsPending} onClick={() => render("gifs")}>
                  {gifsPending ? "Making GIFs…" : "Make GIFs"}
                </button>
                {guide.steps.some((s) => s.gif_url) && (
                  <div className="row">
                    {guide.steps.map((s, i) =>
                      s.gif_url ? (
                        <a key={s.id} className="btn small" href={s.gif_url}>
                          Step {i + 1}
                        </a>
                      ) : null,
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === "details" && (
            <div className="side-body">
              <label className="field">
                Folder
                <select value={guide.folder_id ?? ""} onChange={(e) => patchGuide({ folder_id: e.target.value || null }, 0)}>
                  <option value="">No folder</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                App name (helps the AI)
                <input value={guide.app_name} placeholder="e.g. Salesforce" onChange={(e) => patchGuide({ app_name: e.target.value })} />
              </label>
              <label className="field">
                Language
                <input value={guide.language} onChange={(e) => patchGuide({ language: e.target.value })} />
              </label>
              <span className="faint" style={{ fontSize: 12 }}>Change the language, then “Rewrite all with AI” to translate the text.</span>
            </div>
          )}
        </aside>
      </div>

      {toast && (
        <div className={`toast ${toast.error ? "error" : ""}`} role="status">
          {toast.text}
          <button onClick={() => setToast(null)} aria-label="Dismiss">
            <Icon name="x" size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
