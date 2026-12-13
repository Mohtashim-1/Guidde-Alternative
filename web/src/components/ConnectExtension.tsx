"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { Icon } from "./Icon";

/**
 * One-click connect. The extension opens this page (?from=extension); we create an extension token
 * and put it in a hidden element that only the extension reads (it injects a script into this tab).
 */
export function ConnectExtension({ appUrl, fromExtension }: { appUrl: string; fromExtension: boolean }) {
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  async function connect() {
    setBusy(true);
    setError("");
    try {
      const t = await api<{ token: string }>("/api/tokens", "POST", { name: "Chrome extension" });
      setToken(t.token);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (fromExtension && !started.current) {
      started.current = true;
      connect();
    }
  }, [fromExtension]);

  if (token && fromExtension) {
    return (
      <div className="panel connect-hero">
        {/* Read by the Guide Recorder extension. */}
        <div id="guide-recorder-connect" data-token={token} data-url={window.location.origin} hidden />
        <div className="success-ring"><Icon name="check" size={34} /></div>
        <h1>Extension connected</h1>
        <p className="muted" style={{ margin: 0 }}>
          You can close this tab. Click the Guide Recorder icon in Chrome and press <strong>Start recording</strong>.
          When you stop, your guide appears in <Link href="/">your library</Link>.
        </p>
      </div>
    );
  }

  return (
    <div className="panel connect-hero">
      <div className="art"><Icon name="puzzle" size={32} /></div>
      <h1>Record a new guide</h1>
      <p className="muted" style={{ margin: 0 }}>Guides are recorded with the Guide Recorder Chrome extension.</p>
      <ol className="check-list">
        <li>
          <span className="n">1</span>
          <span>
            <strong>Install the extension</strong>
            <br />
            <span className="muted" style={{ fontSize: 14 }}>
              Open <code>chrome://extensions</code>, turn on Developer mode, click <em>Load unpacked</em> and choose the <code>extension/dist</code> folder.
            </span>
          </span>
        </li>
        <li>
          <span className="n">2</span>
          <span>
            <strong>Connect it</strong>
            <br />
            <span className="muted" style={{ fontSize: 14 }}>
              Click the Guide Recorder icon → <em>Connect to workspace</em>. It signs in with this account automatically.
            </span>
          </span>
        </li>
        <li>
          <span className="n">3</span>
          <span>
            <strong>Record</strong>
            <br />
            <span className="muted" style={{ fontSize: 14 }}>Start recording, click through your task, press Stop. The guide opens here.</span>
          </span>
        </li>
      </ol>
      <details style={{ width: "100%", textAlign: "left" }}>
        <summary className="muted" style={{ cursor: "pointer", fontSize: 14 }}>Connect manually with a token instead</summary>
        <div className="stack" style={{ marginTop: 12 }}>
          {token ? (
            <>
              <span className="muted" style={{ fontSize: 13 }}>
                Paste these into the extension’s settings (workspace URL <code>{appUrl}</code>). The token is shown only once.
              </span>
              <div className="share-link">
                <input readOnly value={token} onFocus={(e) => e.target.select()} aria-label="Extension token" />
                <button className="primary small" onClick={() => navigator.clipboard.writeText(token)}>
                  Copy
                </button>
              </div>
            </>
          ) : (
            <button className="small" style={{ justifySelf: "start" }} disabled={busy} onClick={connect}>
              Create a token
            </button>
          )}
        </div>
      </details>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
