import "server-only";
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { sql } from "./db";
import { env, secureCookies } from "./env";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>;

export const SESSION_COOKIE = "gs";
const SESSION_DAYS = 30;
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export interface User {
  id: string;
  email: string;
  name: string;
}
export interface AuthContext {
  user: User;
  workspaceId: string;
  via: "session" | "token";
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------- passwords
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 32, SCRYPT);
  return `scrypt$${SCRYPT.N}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const [algo, n, saltB64, hashB64] = stored.split("$");
  if (algo !== "scrypt") return false;
  const expected = Buffer.from(hashB64, "base64");
  const actual = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length, { ...SCRYPT, N: Number(n) });
  return timingSafeEqual(actual, expected);
}

// ---------------------------------------------------------------- tokens
export const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
export const newToken = (prefix = "") => prefix + randomBytes(32).toString("base64url");

// ---------------------------------------------------------------- accounts
/** Creates the user, their workspace and owner membership in one transaction. */
export async function createUser(input: {
  email: string;
  name: string;
  passwordHash?: string | null;
  googleSub?: string | null;
}): Promise<User> {
  return sql.begin(async (tx) => {
    const [user] = await tx<User[]>`
      INSERT INTO users (email, name, password_hash, google_sub)
      VALUES (${input.email.toLowerCase()}, ${input.name}, ${input.passwordHash ?? null}, ${input.googleSub ?? null})
      RETURNING id, email, name`;
    const [ws] = await tx<{ id: string }[]>`
      INSERT INTO workspaces (name) VALUES (${`${input.name || input.email.split("@")[0]}'s workspace`}) RETURNING id`;
    await tx`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (${ws.id}, ${user.id}, 'owner')`;
    return user;
  });
}

export async function startSession(userId: string): Promise<void> {
  const token = newToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  await sql`INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (${userId}, ${sha256(token)}, ${expires})`;
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: secureCookies(),
    sameSite: "lax",
    path: "/",
    expires,
  });
}

export async function endSession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await sql`DELETE FROM sessions WHERE token_hash = ${sha256(token)}`;
  jar.delete(SESSION_COOKIE);
}

async function workspaceFor(userId: string): Promise<string> {
  const [m] = await sql<{ workspace_id: string }[]>`
    SELECT workspace_id FROM workspace_members WHERE user_id = ${userId} ORDER BY role = 'owner' DESC LIMIT 1`;
  if (!m) throw new HttpError(403, "no workspace");
  return m.workspace_id;
}

async function userFromSessionToken(token: string | undefined): Promise<User | null> {
  if (!token) return null;
  const [u] = await sql<User[]>`
    SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ${sha256(token)} AND s.expires_at > now()`;
  return u ?? null;
}

/** For server components/pages. */
export async function currentUser(): Promise<AuthContext | null> {
  const user = await userFromSessionToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (!user) return null;
  return { user, workspaceId: await workspaceFor(user.id), via: "session" };
}

/** Only same-site paths, so ?next= can't send people to another site. */
export function safeNext(next: string | undefined | null): string {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
}

/** `next`: the page to come back to after signing in. */
export async function requireUser(next?: string): Promise<AuthContext> {
  const ctx = await currentUser();
  if (!ctx) redirect(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  return ctx;
}

/**
 * For API routes. Accepts the session cookie or `Authorization: Bearer <extension token>`.
 * Cookie-authenticated writes must come from our own origin (CSRF protection).
 */
export async function authenticate(req: Request): Promise<AuthContext> {
  const auth = req.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) {
    const [row] = await sql<(User & { workspace_id: string; token_id: string })[]>`
      SELECT u.id, u.email, u.name, t.workspace_id, t.id AS token_id
      FROM api_tokens t JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = ${sha256(auth.slice(7).trim())}`;
    if (!row) throw new HttpError(401, "invalid token");
    await sql`UPDATE api_tokens SET last_used_at = now() WHERE id = ${row.token_id}`;
    return { user: { id: row.id, email: row.email, name: row.name }, workspaceId: row.workspace_id, via: "token" };
  }

  const token = req.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`))?.[1];
  const user = await userFromSessionToken(token ? decodeURIComponent(token) : undefined);
  if (!user) throw new HttpError(401, "not signed in");
  if (!["GET", "HEAD"].includes(req.method)) {
    const origin = req.headers.get("origin");
    if (origin && origin !== new URL(env.appUrl).origin && origin !== new URL(req.url).origin) {
      throw new HttpError(403, "cross-origin request refused");
    }
  }
  return { user, workspaceId: await workspaceFor(user.id), via: "session" };
}

/** Viewer fingerprint for de-duplicated view counts (no raw IP stored). */
export async function viewerHash(): Promise<string> {
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? "local";
  return sha256(`${ip}|${h.get("user-agent") ?? ""}|${new Date().toISOString().slice(0, 10)}`);
}
