"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FolderRow } from "@/lib/types";
import { api } from "./api";
import { plain } from "./Rich";
import { Icon } from "./Icon";

export interface GuideCard {
  id: string;
  title: string;
  folder_id: string | null;
  render_status: string;
  visibility: string;
  view_count: number;
  updated_at: string;
  step_count: number;
  thumb_url: string | null;
  video_duration_ms: number | null;
}

const STATUS: Record<string, [string, string]> = {
  ready: ["Video ready", "ok"],
  queued: ["Queued", "info"],
  rendering: ["Rendering…", "info"],
  failed: ["Render failed", "bad"],
};

const fmtTime = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;

function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString();
}

function CardMenu({
  g,
  folders,
  onMove,
  onDelete,
}: {
  g: GuideCard;
  folders: FolderRow[];
  onMove: (folderId: string | null) => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [sure, setSure] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) {
        setOpen(false);
        setSure(false);
      }
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  return (
    <div className="menu" ref={ref}>
      <button className="icon-btn" aria-label="Guide actions" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="more" size={18} />
      </button>
      {open && (
        <div className="menu-pop" role="menu">
          <Link href={`/guides/${g.id}`}><Icon name="pencil" size={15} /> Edit</Link>
          <div className="sep" />
          <div className="label">Move to folder</div>
          <button onClick={() => { onMove(null); setOpen(false); }}><span className="menu-check">{g.folder_id === null && <Icon name="check" size={14} />}</span>No folder</button>
          {folders.map((f) => (
            <button key={f.id} onClick={() => { onMove(f.id); setOpen(false); }}>
              <span className="menu-check">{g.folder_id === f.id && <Icon name="check" size={14} />}</span>{f.name}
            </button>
          ))}
          <div className="sep" />
          {sure ? (
            <button className="danger" onClick={onDelete}>
              Click again to delete forever
            </button>
          ) : (
            <button className="danger" onClick={() => setSure(true)}>
              <Icon name="trash" size={15} /> Delete guide
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function Dashboard({
  initialFolders,
  initialGuides,
  extensionConnected,
  userName,
}: {
  initialFolders: FolderRow[];
  initialGuides: GuideCard[];
  extensionConnected: boolean;
  userName: string;
}) {
  const [folders, setFolders] = useState(initialFolders);
  const [guides, setGuides] = useState(initialGuides);
  const [active, setActive] = useState<string | null>(null); // null = all guides
  const [newFolder, setNewFolder] = useState("");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return guides.filter((g) => (!active || g.folder_id === active) && (!q || plain(g.title).toLowerCase().includes(q)));
  }, [guides, active, query]);
  const activeFolder = folders.find((f) => f.id === active);

  async function run(fn: () => Promise<void>) {
    setError("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const addFolder = () =>
    run(async () => {
      if (!newFolder.trim()) return;
      const f = await api<FolderRow>("/api/folders", "POST", { name: newFolder.trim() });
      setFolders((fs) => [...fs, f].sort((a, b) => a.name.localeCompare(b.name)));
      setNewFolder("");
      setActive(f.id);
    });

  const renameFolder = (f: FolderRow) =>
    run(async () => {
      const name = window.prompt("Folder name", f.name)?.trim();
      if (!name || name === f.name) return;
      const updated = await api<FolderRow>(`/api/folders/${f.id}`, "PATCH", { name });
      setFolders((fs) => fs.map((x) => (x.id === f.id ? updated : x)));
    });

  const deleteFolder = (f: FolderRow) =>
    run(async () => {
      if (!window.confirm(`Delete the folder “${f.name}”? Its guides are kept and move to “All guides”.`)) return;
      await api(`/api/folders/${f.id}`, "DELETE");
      setFolders((fs) => fs.filter((x) => x.id !== f.id));
      setGuides((gs) => gs.map((g) => (g.folder_id === f.id ? { ...g, folder_id: null } : g)));
      setActive(null);
    });

  const moveGuide = (g: GuideCard, folderId: string | null) =>
    run(async () => {
      await api(`/api/guides/${g.id}`, "PATCH", { folder_id: folderId });
      setGuides((gs) => gs.map((x) => (x.id === g.id ? { ...x, folder_id: folderId } : x)));
    });

  const deleteGuide = (g: GuideCard) =>
    run(async () => {
      await api(`/api/guides/${g.id}`, "DELETE");
      setGuides((gs) => gs.filter((x) => x.id !== g.id));
    });

  return (
    <div className="dash">
      <aside className="sidebar">
        <div className="sidebar-label">Library</div>
        <button className={`item ${active === null ? "active" : ""}`} onClick={() => setActive(null)}>
          <Icon name="library" size={16} /> All guides <span className="count">{guides.length}</span>
        </button>
        <div className="sidebar-label">Folders</div>
        {folders.map((f) => (
          <button key={f.id} className={`item ${active === f.id ? "active" : ""}`} onClick={() => setActive(f.id)}>
            <Icon name="folder" size={16} /> {f.name} <span className="count">{guides.filter((g) => g.folder_id === f.id).length}</span>
          </button>
        ))}
        <form
          className="new-folder"
          onSubmit={(e) => {
            e.preventDefault();
            addFolder();
          }}
        >
          <input placeholder="+ New folder" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} aria-label="New folder name" />
          {newFolder.trim() && <button className="small soft">Add</button>}
        </form>
      </aside>

      <section>
        <div className="page-head">
          <div>
            <h1>{activeFolder ? activeFolder.name : userName ? `Hi, ${userName.split(" ")[0]}` : "Your guides"}</h1>
            <p className="muted">
              {activeFolder ? `${shown.length} guide${shown.length === 1 ? "" : "s"} in this folder` : "Every recording becomes a step-by-step guide and a narrated video."}
            </p>
          </div>
          <div className="row">
            {activeFolder && (
              <>
                <button className="small" onClick={() => renameFolder(activeFolder)}>
                  Rename
                </button>
                <button className="small danger" onClick={() => deleteFolder(activeFolder)}>
                  Delete folder
                </button>
              </>
            )}
            {guides.length > 0 && (
              <div className="search">
                <input placeholder="Search guides" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search guides" />
              </div>
            )}
          </div>
        </div>
        {error && <p className="error" style={{ marginBottom: 12 }}>{error}</p>}

        {!extensionConnected && (
          <div className="panel section" style={{ marginBottom: 20, gridTemplateColumns: "auto 1fr auto", alignItems: "center", background: "var(--accent-tint)" }}>
            <span className="tile-ico"><Icon name="puzzle" size={22} /></span>
            <div>
              <strong>Connect the Chrome extension to start recording</strong>
              <div className="muted" style={{ fontSize: 14 }}>One click: no tokens to copy.</div>
            </div>
            <Link className="btn primary" href="/extension/connect">
              Connect extension
            </Link>
          </div>
        )}

        {shown.length === 0 ? (
          <div className="panel empty-state">
            <div className="art"><Icon name="video" size={30} /></div>
            <h2 style={{ fontSize: 20 }}>{query ? "No guides match your search" : guides.length ? "No guides in this folder" : "Create your first guide"}</h2>
            {!guides.length && (
              <>
                <p className="muted" style={{ margin: 0, maxWidth: 480 }}>
                  Record any workflow in Chrome. The AI writes each step, adds highlights and a voiceover, and makes a video you can share.
                </p>
                <div className="steps-howto">
                  <div><b>1. Click the extension</b>Guide Recorder icon in Chrome’s toolbar → Start recording.</div>
                  <div><b>2. Do the task</b>Click through it normally. Each click becomes a step with a screenshot.</div>
                  <div><b>3. Press Stop</b>The guide opens here, written by AI and ready to edit and share.</div>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="cards">
            {shown.map((g) => {
              const status = STATUS[g.render_status];
              return (
                <article key={g.id} className="panel card">
                  <Link
                    href={`/guides/${g.id}`}
                    className="thumb"
                    style={g.thumb_url ? { backgroundImage: `url("${g.thumb_url}")` } : undefined}
                    aria-label={`Open ${plain(g.title)}`}
                  >
                    <span className="play">
                      <span><Icon name="pencil" size={18} /></span>
                    </span>
                    <span className="thumb-meta">
                      <span className="pill">{g.step_count} steps</span>
                      {g.video_duration_ms && g.render_status === "ready" && <span className="pill"><Icon name="play" size={10} /> {fmtTime(g.video_duration_ms)}</span>}
                    </span>
                  </Link>
                  <div className="card-body">
                    <Link href={`/guides/${g.id}`} className="card-title">
                      {plain(g.title)}
                    </Link>
                  </div>
                  <div className="card-foot">
                    <span className="row" style={{ gap: 6 }}>
                      <span className="faint" style={{ fontSize: 12 }}>{ago(g.updated_at)}</span>
                      {status && (
                        <span className={`badge ${status[1]}`}>
                          <span className="dot" /> {status[0]}
                        </span>
                      )}
                      {g.visibility === "public" && <span className="badge info"><Icon name="eye" size={13} /> {g.view_count}</span>}
                    </span>
                    <CardMenu g={g} folders={folders} onMove={(f) => moveGuide(g, f)} onDelete={() => deleteGuide(g)} />
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
