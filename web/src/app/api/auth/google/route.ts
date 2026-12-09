import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { safeNext } from "@/lib/auth";
import { env, googleEnabled, secureCookies } from "@/lib/env";

// Step 1 of Google sign-in: redirect to Google with a CSRF state cookie.
export async function GET(req: Request) {
  if (!googleEnabled()) return NextResponse.json({ error: "Google sign-in is not configured" }, { status: 404 });
  const state = randomBytes(16).toString("base64url");
  const jar = await cookies();
  const opts = { httpOnly: true, secure: secureCookies(), sameSite: "lax" as const, path: "/", maxAge: 600 };
  jar.set("g_state", state, opts);
  // Where to go after signing in (same-site paths only).
  jar.set("g_next", safeNext(new URL(req.url).searchParams.get("next")), opts);
  const params = new URLSearchParams({
    client_id: env.google.clientId,
    redirect_uri: `${env.appUrl}/api/auth/google/callback`,
    response_type: "code",
    scope: "openid email profile",
    state,
    prompt: "select_account",
  });
  return NextResponse.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
}
