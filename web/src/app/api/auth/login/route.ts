import { HttpError, startSession, verifyPassword } from "@/lib/auth";
import { sql } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { loginSchema } from "@/lib/schemas";

export const POST = route(async (req: Request) => {
  const input = loginSchema.parse(await body(req));
  const [u] = await sql<{ id: string; email: string; name: string; password_hash: string | null }[]>`
    SELECT id, email, name, password_hash FROM users WHERE email = ${input.email.toLowerCase()}`;
  // Same message whether the email exists or not.
  if (!u || !(await verifyPassword(input.password, u.password_hash))) throw new HttpError(401, "Wrong email or password");
  await startSession(u.id);
  return json({ user: { id: u.id, email: u.email, name: u.name } });
});
