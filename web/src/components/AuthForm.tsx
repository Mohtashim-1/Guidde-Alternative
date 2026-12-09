"use client";

import Link from "next/link";
import { useState } from "react";

export function AuthForm({
  mode,
  googleEnabled,
  initialError,
  next = "/",
}: {
  mode: "login" | "signup";
  googleEnabled: boolean;
  initialError?: string;
  next?: string;
}) {
  const qs = next !== "/" ? `?next=${encodeURIComponent(next)}` : "";
  const [error, setError] = useState(initialError ?? "");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const data = Object.fromEntries(new FormData(e.currentTarget));
    const r = await fetch(`/api/auth/${mode}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data),
    });
    if (r.ok) {
      window.location.href = next; // already validated as a same-site path by the page
      return;
    }
    const body = await r.json().catch(() => ({}));
    setError(body.issues?.[0]?.message ?? body.error ?? "Something went wrong");
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="panel auth-card">
      <h1 style={{ fontSize: 22 }}>{mode === "login" ? "Sign in" : "Create your account"}</h1>
      {googleEnabled && (
        <>
          <a className="btn" href="/api/auth/google">
            Continue with Google
          </a>
          <div className="divider">or</div>
        </>
      )}
      {mode === "signup" && (
        <label className="field">
          Name
          <input name="name" autoComplete="name" />
        </label>
      )}
      <label className="field">
        Email
        <input name="email" type="email" required autoComplete="email" />
      </label>
      <label className="field">
        Password
        <input
          name="password"
          type="password"
          required
          minLength={mode === "signup" ? 8 : 1}
          autoComplete={mode === "signup" ? "new-password" : "current-password"}
        />
      </label>
      {error && <p className="error">{error}</p>}
      <button className="primary" disabled={busy}>
        {busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}
      </button>
      <p className="muted" style={{ margin: 0, fontSize: 14 }}>
        {mode === "login" ? (
          <>
            No account? <Link href={`/signup${qs}`}>Create one</Link>
          </>
        ) : (
          <>
            Have an account? <Link href={`/login${qs}`}>Sign in</Link>
          </>
        )}
      </p>
    </form>
  );
}
