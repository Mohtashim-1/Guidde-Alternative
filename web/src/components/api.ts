// Client-side fetch helper: JSON in/out, throws with the server's error message.
export async function api<T = unknown>(path: string, method = "GET", body?: unknown): Promise<T> {
  const r = await fetch(path, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401) {
    window.location.href = "/login";
    throw new Error("Signed out");
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.issues?.[0]?.message ?? data.error ?? `Request failed (${r.status})`);
  return data as T;
}
