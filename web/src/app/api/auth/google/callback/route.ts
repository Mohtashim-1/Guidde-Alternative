import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { createUser, safeNext, startSession } from "@/lib/auth";
import { sql } from "@/lib/db";
import { env, googleEnabled } from "@/lib/env";

const fail = (reason: string) => NextResponse.redirect(`${env.appUrl}/login?error=${encodeURIComponent(reason)}`);

// Step 2 of Google sign-in: verify state, exchange the code, find or create the user.
export async function GET(req: Request) {
  if (!googleEnabled()) return fail("Google sign-in is not configured");
  const url = new URL(req.url);
  const jar = await cookies();
  const expected = jar.get("g_state")?.value;
  const next = safeNext(jar.get("g_next")?.value);
  jar.delete("g_state");
  jar.delete("g_next");
  if (!expected || url.searchParams.get("state") !== expected) return fail("Sign-in expired, please try again");
  const code = url.searchParams.get("code");
  if (!code) return fail("Google sign-in was cancelled");

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.google.clientId,
      client_secret: env.google.clientSecret,
      redirect_uri: `${env.appUrl}/api/auth/google/callback`,
      grant_type: "authorization_code",
    }),
  });
  if (!tokenRes.ok) return fail("Google sign-in failed");
  const { access_token } = (await tokenRes.json()) as { access_token?: string };

  const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { authorization: `Bearer ${access_token}` },
  });
  if (!infoRes.ok) return fail("Google sign-in failed");
  const info = (await infoRes.json()) as { sub: string; email?: string; email_verified?: boolean; name?: string };
  if (!info.sub || !info.email || !info.email_verified) return fail("Your Google email is not verified");

  const [bySub] = await sql<{ id: string }[]>`SELECT id FROM users WHERE google_sub = ${info.sub}`;
  let userId = bySub?.id;
  if (!userId) {
    const [byEmail] = await sql<{ id: string }[]>`SELECT id FROM users WHERE email = ${info.email.toLowerCase()}`;
    if (byEmail) {
      // Verified Google email matches an existing account: link them.
      await sql`UPDATE users SET google_sub = ${info.sub} WHERE id = ${byEmail.id}`;
      userId = byEmail.id;
    } else {
      userId = (await createUser({ email: info.email, name: info.name ?? "", googleSub: info.sub })).id;
    }
  }
  await startSession(userId);
  return NextResponse.redirect(`${env.appUrl}${next}`);
}
