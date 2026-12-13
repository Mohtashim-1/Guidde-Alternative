"use client";

import { useState } from "react";
import { api } from "./api";
import { Icon } from "./Icon";

interface Token {
  id: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

export function TokensPanel({ initial, appUrl }: { initial: Token[]; appUrl: string }) {
  const [tokens, setTokens] = useState(initial);
  const [fresh, setFresh] = useState<string | null>(null);
  const [name, setName] = useState("Chrome extension");
  const [error, setError] = useState("");

  async function create() {
    setError("");
    try {
      const t = await api<Token & { token: string }>("/api/tokens", "POST", { name });
      setTokens((ts) => [{ id: t.id, name: t.name, created_at: t.created_at, last_used_at: null }, ...ts]);
      setFresh(t.token);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function revoke(id: string) {
    try {
      await api(`/api/tokens/${id}`, "DELETE");
      setTokens((ts) => ts.filter((t) => t.id !== id));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <section className="panel section">
      <div className="spread">
        <div>
          <h3>Chrome extension</h3>
          <p className="muted" style={{ margin: "4px 0 0", fontSize: 14 }}>
            Browsers connected to this account. Recordings upload here when you press Stop.
          </p>
        </div>
        <a className="btn primary small" href="/extension/connect">
          Connect a browser
        </a>
      </div>
      {tokens.length === 0 && <p className="muted" style={{ margin: 0, fontSize: 14 }}>No browser connected yet.</p>}
      {tokens.length > 0 && (
        <div style={{ display: "grid" }}>
          {tokens.map((t) => (
            <div key={t.id} className="spread" style={{ borderTop: "1px solid var(--border)", padding: "10px 0" }}>
              <div className="row" style={{ gap: 12 }}>
                <span className="tile-ico"><Icon name="puzzle" size={18} /></span>
                <div>
                  <div style={{ fontWeight: 500 }}>{t.name}</div>
                  <div className="faint" style={{ fontSize: 12 }} suppressHydrationWarning>
                    Connected {new Date(t.created_at).toLocaleDateString()} ·{" "}
                    {t.last_used_at ? `last used ${new Date(t.last_used_at).toLocaleString()}` : "not used yet"}
                  </div>
                </div>
              </div>
              <button className="small ghost danger" onClick={() => revoke(t.id)}>
                Disconnect
              </button>
            </div>
          ))}
        </div>
      )}
      <details>
        <summary className="muted" style={{ cursor: "pointer", fontSize: 14 }}>Create a token manually</summary>
        <div className="stack" style={{ marginTop: 12 }}>
          <span className="muted" style={{ fontSize: 13 }}>
            For connecting by hand: paste the workspace URL <code>{appUrl}</code> and the token into the extension’s settings.
          </span>
          <div className="row" style={{ flexWrap: "nowrap" }}>
            <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Token name" />
            <button className="small" onClick={create} disabled={!name.trim()}>
              Create token
            </button>
          </div>
          {fresh && (
            <>
              <span className="muted" style={{ fontSize: 13 }}>Copy this token now. You won&apos;t see it again.</span>
              <div className="share-link">
                <input readOnly value={fresh} data-testid="new-token" onFocus={(e) => e.target.select()} aria-label="New token" />
                <button className="primary small" onClick={() => navigator.clipboard.writeText(fresh)}>
                  Copy
                </button>
              </div>
            </>
          )}
        </div>
      </details>
      {error && <p className="error">{error}</p>}
    </section>
  );
}
