"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Annotations, ClientGuide, ClientStep, FolderRow } from "@/lib/types";
import { VOICES } from "@/lib/types";
import { api } from "./api";
import { Screenshot } from "./Screenshot";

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

const secs = (ms: number | null) => (ms == null ? "" : String(Math.round(ms / 100) / 10));
const toMs = (v: string) => (v.trim() === "" ? null : Math.max(0, Math.round(parseFloat(v) * 1000)) || 0);
const fmtTime = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;

function rawDescription(s: ClientStep): string {
  const e = s.element as Record<string, string>;
  const name = e.label ?? e.aria_label ?? e.text ?? e.title ?? e.placeholder ?? e.alt ?? e.name;
  if (s.action === "navigate") return `Opened ${s.page_title || s.url}`;
  return `${s.action} ${name ? `"${name}"` : `unlabeled ${e.tag ?? "element"}`}${s.action === "select" && s.value ? ` → ${s.value}` : ""}`;
}

export function Editor({ initial, folders }: { initial: ClientGuide; folders: FolderRow[] }) {
  const [guide, setGuide] = useState(initial);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [gifsPending, setGifsPending] = useState(false);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const pending = useRef(0);
  const audio = useRef<HTMLAudioElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const recordingMode = guide.has_recording && guide.use_recording;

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
          setMessage({ text: (e as Error).message, error: true });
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

  // Warn before leaving with unsaved edits.
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => {
      if (timers.current.size || pending.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, []);

  async function act<T>(label: string, fn: () => Promise<T>, done?: (r: T) => void) {
    setBusy(label);
    setMessage(null);
    try {
      const r = await fn();
      done?.(r);
    } catch (e) {
      setMessage({ text: (e as Error).message, error: true });
    } finally {
      setBusy(null);
    }
  }

  /** Replace server-owned fields, keep the user's in-progress text. */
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
          if (gifsDone) {
            setGifsPending(false);
            setMessage(gifJob.status === "done" ? { text: "GIFs are ready: download them from each step." } : { text: "GIF export failed.", error: true });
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
    setMessage(null);
    try {
      const r = await api<{ guide: ClientGuide; model: string; fallback_count: number }>(
        `/api/guides/${guide.id}/generate`,
        "POST",
        stepIds ? { step_ids: stepIds } : {},
      );
      if (stepIds) applyServerSteps(r.guide);
      else setGuide(r.guide);
      setMessage({
        text: r.fallback_count ? `Done. ${r.fallback_count} step(s) used template text because the AI failed on them.` : `Written by ${r.model}.`,
      });
    } catch (e) {
      setMessage({ text: (e as Error).message, error: true });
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
        setMessage({ text: "Making GIFs…" });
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
    ids.splice(ids.indexOf(targetId) + (guide.steps.findIndex((s) => s.id === dragId) < guide.steps.findIndex((s) => s.id === targetId) ? 1 : 0), 0, dragId);
    reorder(ids);
  };

  const stepOp = (op: "merge" | "split", id: string) =>
    act(`${op}:${id}`, () => api<ClientGuide>(`/api/guides/${guide.id}/steps/${id}/${op}`, "POST"), applyServerSteps);

  const deleteStep = (id: string) =>
    act(`delete:${id}`, () => api(`/api/guides/${guide.id}/steps/${id}`, "DELETE"), () => {
      setGuide((g) => ({ ...g, steps: g.steps.filter((s) => s.id !== id).map((s, i) => ({ ...s, position: i })) }));
      setConfirm(null);
    });

  async function speak(key: string, text: string) {
    if (!text.trim()) return setMessage({ text: "Nothing to read yet.", error: true });
    audio.current?.pause();
    setBusy(`voice:${key}`);
    try {
      const r = await fetch("/api/tts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text, voice: guide.voice }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "Voiceover failed");
      audio.current = new Audio(URL.createObjectURL(await r.blob()));
      await audio.current.play();
    } catch (e) {
      setMessage({ text: (e as Error).message, error: true });
    } finally {
      setBusy(null);
    }
  }

  const copy = async (text: string, what: string) => {
    await navigator.clipboard.writeText(text);
    setMessage({ text: `${what} copied.` });
  };

  const seek = (ms: number) => {
    if (videoRef.current) {
      videoRef.current.currentTime = ms / 1000;
      videoRef.current.play();
    }
  };

  const hasText = guide.steps.some((s) => s.title.trim());

  // ------------------------------------------------------------ UI
  return (
    <div className="editor">
      <div style={{ display: "grid", gap: 16, minWidth: 0 }}>
        <div className="spread">
          <Link href="/" className="muted">
            ← All guides
          </Link>
          <span className="saved" aria-live="polite">
            {saveState === "saving" ? "Saving…" : saveState === "saved" ? "All changes saved" : saveState === "error" ? "Not saved" : ""}
          </span>
        </div>
        <input
          className="title-input"
          aria-label="Guide title"
          value={guide.title}
          onChange={(e) => patchGuide({ title: e.target.value })}
        />
        <textarea
          aria-label="Summary"
          placeholder="Summary"
          value={guide.summary}
          onChange={(e) => patchGuide({ summary: e.target.value })}
        />
        <div className="row">
          {hasText && confirm !== "generate" ? (
            <button className="primary" disabled={!!busy} onClick={() => setConfirm("generate")}>
              ✨ Regenerate all text
            </button>
          ) : (
            <button className="primary" disabled={!!busy} onClick={() => runGenerate()}>
              {busy === "generate" ? "Writing…" : hasText ? "Replace all text?" : "✨ Generate text with AI"}
            </button>
          )}
          {confirm === "generate" && (
            <button className="small ghost" onClick={() => setConfirm(null)}>
              Cancel
            </button>
          )}
          {message && (
            <span className={message.error ? "error" : "muted"} role="status">
              {message.text}
            </span>
          )}
        </div>

        {guide.video_url && guide.render_status === "ready" && (
          <section className="panel section">
            <div className="spread">
              <h3>Video</h3>
              {guide.video_duration_ms && <span className="muted">{fmtTime(guide.video_duration_ms)}</span>}
            </div>
            <video ref={videoRef} className="video" src={guide.video_url} controls preload="metadata" />
            {guide.chapters.length > 0 && (
              <div className="chapters">
                {guide.chapters.map((c, i) => (
                  <button key={c.step_id + i} className="chapter" onClick={() => seek(c.start_ms)}>
                    <span className="t">{fmtTime(c.start_ms)}</span>
                    <span>{c.title.replace(/\*\*(.+?)\*\*/g, "$1")}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        <div className="steps">
          {guide.steps.map((s, i) => {
            const ann = s.annotations;
            const setAnn = (k: keyof Annotations, v: boolean) => patchStep(s.id, { annotations: { ...ann, [k]: v } }, 0);
            return (
              <article
                key={s.id}
                data-testid="step"
                className={`panel step ${dragId === s.id ? "dragging" : ""} ${overId === s.id && dragId !== s.id ? "drop-target" : ""}`}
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
              >
                <Screenshot step={s} />
                <div className="step-body">
                  <div className="spread">
                    <div className="row">
                      <span
                        className="drag-handle"
                        draggable
                        title="Drag to reorder"
                        onDragStart={(e) => {
                          setDragId(s.id);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        onDragEnd={() => {
                          setDragId(null);
                          setOverId(null);
                        }}
                      >
                        ⠿
                      </span>
                      <span className="num">{i + 1}</span>
                      {s.needs_vision && <span className="badge warn">Check: unlabeled element</span>}
                      {s.fallback && <span className="badge warn">Template text</span>}
                    </div>
                    <div className="row">
                      <button className="small ghost" aria-label="Move up" disabled={i === 0 || !!busy} onClick={() => move(s.id, -1)}>
                        ▲
                      </button>
                      <button
                        className="small ghost"
                        aria-label="Move down"
                        disabled={i === guide.steps.length - 1 || !!busy}
                        onClick={() => move(s.id, 1)}
                      >
                        ▼
                      </button>
                    </div>
                  </div>
                  <div className="raw">{rawDescription(s)}</div>
                  <label className="field">
                    Title
                    <input value={s.title} onChange={(e) => patchStep(s.id, { title: e.target.value })} />
                  </label>
                  <label className="field">
                    Description
                    <textarea value={s.description} onChange={(e) => patchStep(s.id, { description: e.target.value })} />
                  </label>
                  <label className="field">
                    Narration (voiceover)
                    <textarea value={s.narration} onChange={(e) => patchStep(s.id, { narration: e.target.value })} />
                  </label>
                  <div className="toggles">
                    <label className="check">
                      <input type="checkbox" checked={ann.box} onChange={(e) => setAnn("box", e.target.checked)} /> Highlight
                    </label>
                    <label className="check">
                      <input type="checkbox" checked={ann.arrow} onChange={(e) => setAnn("arrow", e.target.checked)} /> Arrow
                    </label>
                    <label className="check">
                      <input type="checkbox" checked={ann.ripple} onChange={(e) => setAnn("ripple", e.target.checked)} /> Click ripple
                    </label>
                    <label className="check">
                      <input type="checkbox" checked={ann.zoom} onChange={(e) => setAnn("zoom", e.target.checked)} /> Zoom
                    </label>
                  </div>
                  {recordingMode ? (
                    <div className="row">
                      <label className="field">
                        Clip start (s)
                        <input
                          className="inline-num"
                          type="number"
                          step="0.1"
                          min="0"
                          placeholder="auto"
                          defaultValue={secs(s.clip_start_ms)}
                          onBlur={(e) => patchStep(s.id, { clip_start_ms: toMs(e.target.value) }, 0)}
                        />
                      </label>
                      <label className="field">
                        Clip end (s)
                        <input
                          className="inline-num"
                          type="number"
                          step="0.1"
                          min="0"
                          placeholder="auto"
                          defaultValue={secs(s.clip_end_ms)}
                          onBlur={(e) => patchStep(s.id, { clip_end_ms: toMs(e.target.value) }, 0)}
                        />
                      </label>
                      <span className="muted" style={{ fontSize: 12, alignSelf: "end" }}>
                        Recorded at {secs(s.timestamp_ms)}s
                      </span>
                    </div>
                  ) : (
                    <label className="field">
                      Duration (s, empty = fit the voiceover)
                      <input
                        className="inline-num"
                        type="number"
                        step="0.5"
                        min="0.5"
                        placeholder="auto"
                        defaultValue={secs(s.duration_ms)}
                        onBlur={(e) => patchStep(s.id, { duration_ms: toMs(e.target.value) }, 0)}
                      />
                    </label>
                  )}
                  <div className="row">
                    <button className="small" disabled={!!busy} onClick={() => speak(s.id, s.narration)}>
                      {busy === `voice:${s.id}` ? "Loading…" : "▶ Voiceover"}
                    </button>
                    <button className="small" disabled={!!busy} onClick={() => runGenerate([s.id])}>
                      {busy === `rewrite:${s.id}` ? "Writing…" : "✨ Rewrite"}
                    </button>
                    <button className="small" disabled={!!busy} onClick={() => stepOp("split", s.id)}>
                      Split
                    </button>
                    <button className="small" disabled={!!busy || i === guide.steps.length - 1} onClick={() => stepOp("merge", s.id)}>
                      Merge with next
                    </button>
                    {confirm === `delete:${s.id}` ? (
                      <button className="small danger" onClick={() => deleteStep(s.id)}>
                        Confirm delete
                      </button>
                    ) : (
                      <button className="small ghost danger" disabled={!!busy} onClick={() => setConfirm(`delete:${s.id}`)}>
                        Delete
                      </button>
                    )}
                    {s.gif_url && (
                      <a className="btn small" href={s.gif_url}>
                        GIF
                      </a>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
          {guide.steps.length === 0 && <div className="panel empty-state">This guide has no steps.</div>}
        </div>
      </div>

      <aside className="editor-side">
        <section className="panel section">
          <h3>Video</h3>
          <div className="row">
            <button className="primary" disabled={rendering || !!busy || !guide.steps.length} onClick={() => render("video")}>
              {rendering ? (guide.render_status === "queued" ? "Queued…" : "Rendering…") : guide.video_url ? "Re-render video" : "Render video"}
            </button>
            {guide.video_download_url && guide.render_status === "ready" && (
              <a className="btn" href={guide.video_download_url}>
                Download MP4
              </a>
            )}
          </div>
          {guide.render_status === "failed" && <p className="error">Render failed: {guide.render_error}</p>}
          {rendering && <p className="muted" style={{ margin: 0, fontSize: 13 }}>This takes about a few seconds per step.</p>}
          <label className="check">
            <input type="checkbox" checked={guide.intro_slide} onChange={(e) => patchGuide({ intro_slide: e.target.checked }, 0)} /> Intro slide
          </label>
          {guide.intro_slide && (
            <label className="field">
              Intro narration
              <textarea value={guide.intro_narration} onChange={(e) => patchGuide({ intro_narration: e.target.value })} />
              <button className="small" style={{ justifySelf: "start" }} onClick={() => speak("intro", guide.intro_narration)}>
                {busy === "voice:intro" ? "Loading…" : "▶ Listen"}
              </button>
            </label>
          )}
          <label className="check">
            <input type="checkbox" checked={guide.outro_slide} onChange={(e) => patchGuide({ outro_slide: e.target.checked }, 0)} /> Outro slide
          </label>
          {guide.outro_slide && (
            <label className="field">
              Outro narration
              <textarea value={guide.outro_narration} onChange={(e) => patchGuide({ outro_narration: e.target.value })} />
            </label>
          )}
          <label className="field">
            Voice
            <select value={guide.voice} onChange={(e) => patchGuide({ voice: e.target.value }, 0)}>
              {VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label} ({v.id})
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Audio
            <select value={guide.audio_source} onChange={(e) => patchGuide({ audio_source: e.target.value as ClientGuide["audio_source"] }, 0)}>
              <option value="ai">AI voiceover</option>
              <option value="mic" disabled={!guide.recording_has_audio}>
                My recorded voice{guide.recording_has_audio ? "" : " (no mic recording)"}
              </option>
              <option value="none">No audio</option>
            </select>
          </label>
          {guide.has_recording && (
            <label className="check">
              <input type="checkbox" checked={guide.use_recording} onChange={(e) => patchGuide({ use_recording: e.target.checked }, 0)} /> Use screen
              recording (instead of screenshots)
            </label>
          )}
          {guide.has_camera && (
            <label className="check">
              <input type="checkbox" checked={guide.show_camera} onChange={(e) => patchGuide({ show_camera: e.target.checked }, 0)} /> Webcam bubble
            </label>
          )}
          <div className="row">
            <label className="field" style={{ flex: 1 }}>
              Brand color
              <input type="color" value={guide.brand_color} onChange={(e) => patchGuide({ brand_color: e.target.value }, 300)} />
            </label>
          </div>
          <button className="small" disabled={!!busy || gifsPending} onClick={() => render("gifs")}>
            {gifsPending ? "Making GIFs…" : "Make a GIF for each step"}
          </button>
        </section>

        <section className="panel section">
          <h3>Share</h3>
          <label className="check">
            <input
              type="checkbox"
              checked={guide.visibility === "public"}
              onChange={(e) => patchGuide({ visibility: e.target.checked ? "public" : "private" }, 0)}
            />{" "}
            Anyone with the link can view
          </label>
          {guide.visibility === "public" ? (
            <>
              <div className="codebox">{guide.share_url}</div>
              <div className="row">
                <button className="small" onClick={() => copy(guide.share_url, "Link")}>
                  Copy link
                </button>
                <a className="btn small" href={guide.share_url} target="_blank" rel="noreferrer">
                  Open
                </a>
                <button className="small" onClick={() => copy(guide.embed_code, "Embed code")}>
                  Copy embed code
                </button>
              </div>
              <span className="muted" style={{ fontSize: 13 }}>
                {guide.view_count} view{guide.view_count === 1 ? "" : "s"}
              </span>
            </>
          ) : (
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              Private: only people in your workspace can open it.
            </p>
          )}
        </section>

        <section className="panel section">
          <h3>Export</h3>
          <div className="row">
            <a className="btn small" href={`/api/guides/${guide.id}/export?format=pdf`}>
              PDF
            </a>
            <a className="btn small" href={`/api/guides/${guide.id}/export?format=html`}>
              Web page
            </a>
            <a className="btn small" href={`/api/guides/${guide.id}/export?format=md`}>
              Markdown
            </a>
          </div>
        </section>

        <section className="panel section">
          <h3>Details</h3>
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
            <input value={guide.app_name} onChange={(e) => patchGuide({ app_name: e.target.value })} />
          </label>
          <label className="field">
            Language
            <input value={guide.language} onChange={(e) => patchGuide({ language: e.target.value })} />
          </label>
        </section>
      </aside>
    </div>
  );
}
