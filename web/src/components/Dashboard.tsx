"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { FolderRow } from "@/lib/types";
import { api } from "./api";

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
}

const STATUS: Record<string, [string, string]> = {
  ready: ["Video ready", "ok"],
  queued: ["Queued", "info"],
  rendering: ["Rendering…", "info"],
  failed: ["Render failed", "bad"],
};

function plain(s: string) {
  return s.replace(/\*\*(.+?)\*\*/g, "$1");
}

export function Dashboard({ initialFolders, initialGuides }: { initialFolders: FolderRow[]; initialGuides: GuideCard[] }) {
  const [folders, setFolders] = useState(initialFolders);
  const [guides, setGuides] = useState(initialGuides);
  const [active, setActive] = useState<string | null>(null); // null = all guides
  const [newFolder, setNewFolder] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [error, setError] = useState("");

  const shown = useMemo(() => (active ? guides.filter((g) => g.folder_id === active) : guides), [guides, active]);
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
      setConfirmDelete(null);
    });

  return (
    <div className="dash">
      <aside className="panel sidebar">
        <button className={`item ${active === null ? "active" : ""}`} onClick={() => setActive(null)}>
          All guides <span className="muted">{guides.length}</span>
        </button>
        {folders.map((f) => (
          <button key={f.id} className={`item ${active === f.id ? "active" : ""}`} onClick={() => setActive(f.id)}>
            📁 {f.name} <span className="muted">{guides.filter((g) => g.folder_id === f.id).length}</span>
          </button>
        ))}
        <form
          className="row"
          style={{ marginTop: 8, flexWrap: "nowrap" }}
          onSubmit={(e) => {
            e.preventDefault();
            addFolder();
          }}
        >
          <input placeholder="New folder" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} aria-label="New folder name" />
          <button className="small" disabled={!newFolder.trim()}>
            Add
          </button>
        </form>
      </aside>

      <section style={{ display: "grid", gap: 16 }}>
        <div className="spread">
          <h1 style={{ fontSize: 24 }}>{activeFolder ? activeFolder.name : "All guides"}</h1>
          {activeFolder && (
            <div className="row">
              <button className="small" onClick={() => renameFolder(activeFolder)}>
                Rename
              </button>
              <button className="small danger" onClick={() => deleteFolder(activeFolder)}>
                Delete folder
              </button>
            </div>
          )}
        </div>
        {error && <p className="error">{error}</p>}

        {shown.length === 0 ? (
          <div className="panel empty-state">
            <h2 style={{ fontSize: 18 }}>{guides.length ? "No guides in this folder" : "No guides yet"}</h2>
            <p className="muted" style={{ margin: 0, maxWidth: 460 }}>
              Record a workflow with the Chrome extension. Connect it in <Link href="/settings">Settings</Link>, then click
              Start recording. Your guide appears here when you stop.
            </p>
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
                  />
                  <div className="card-body">
                    <Link href={`/guides/${g.id}`} className="card-title">
                      {plain(g.title)}
                    </Link>
                    <div className="row">
                      <span className="badge">{g.step_count} steps</span>
                      {status && <span className={`badge ${status[1]}`}>{status[0]}</span>}
                      {g.visibility === "public" && <span className="badge info">Public · {g.view_count} views</span>}
                    </div>
                    <div className="row" style={{ flexWrap: "nowrap" }}>
                      <select
                        aria-label="Move to folder"
                        value={g.folder_id ?? ""}
                        onChange={(e) => moveGuide(g, e.target.value || null)}
                        style={{ fontSize: 13, padding: "4px 6px" }}
                      >
                        <option value="">No folder</option>
                        {folders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                      {confirmDelete === g.id ? (
                        <button className="small danger" onClick={() => deleteGuide(g)}>
                          Confirm
                        </button>
                      ) : (
                        <button className="small ghost danger" onClick={() => setConfirmDelete(g.id)} aria-label="Delete guide">
                          Delete
                        </button>
                      )}
                    </div>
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
