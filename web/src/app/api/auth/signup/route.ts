import { createUser, hashPassword, HttpError, startSession } from "@/lib/auth";
import { sql } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { signupSchema } from "@/lib/schemas";

export const POST = route(async (req: Request) => {
  const input = signupSchema.parse(await body(req));
  const [exists] = await sql`SELECT 1 FROM users WHERE email = ${input.email.toLowerCase()}`;
  if (exists) throw new HttpError(409, "An account with this email already exists");
  const user = await createUser({ email: input.email, name: input.name, passwordHash: await hashPassword(input.password) });
  await startSession(user.id);
  return json({ user }, 201);
});
