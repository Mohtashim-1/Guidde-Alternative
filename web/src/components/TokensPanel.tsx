"use client";

import { useState } from "react";
import { api } from "./api";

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
      <h3>Connect the Chrome extension</h3>
      <ol style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 4 }}>
        <li>Create a token below and copy it (it is shown only once).</li>
        <li>
          In the extension, open <strong>Settings</strong> and paste the workspace URL <code>{appUrl}</code> and the token.
        </li>
        <li>Record. When you stop, the guide uploads here automatically.</li>
      </ol>
      <div className="row" style={{ flexWrap: "nowrap" }}>
        <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Token name" />
        <button className="primary" onClick={create} disabled={!name.trim()}>
          Create token
        </button>
      </div>
      {fresh && (
        <div style={{ display: "grid", gap: 6 }}>
          <span className="muted" style={{ fontSize: 13 }}>
            Copy this token now. You won&apos;t see it again.
          </span>
          <div className="codebox" data-testid="new-token">
            {fresh}
          </div>
          <button className="small" style={{ justifySelf: "start" }} onClick={() => navigator.clipboard.writeText(fresh)}>
            Copy token
          </button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {tokens.length > 0 && (
        <div style={{ display: "grid", gap: 6 }}>
          {tokens.map((t) => (
            <div key={t.id} className="spread" style={{ borderTop: "1px solid var(--border)", paddingTop: 8 }}>
              <div>
                <div>{t.name}</div>
                <div className="muted" style={{ fontSize: 12 }}>
                  Created {new Date(t.created_at).toLocaleDateString()} ·{" "}
                  {t.last_used_at ? `last used ${new Date(t.last_used_at).toLocaleString()}` : "never used"}
                </div>
              </div>
              <button className="small danger" onClick={() => revoke(t.id)}>
                Revoke
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
