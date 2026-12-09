import { redirect } from "next/navigation";
import { AuthForm } from "@/components/AuthForm";
import { currentUser, safeNext } from "@/lib/auth";
import { googleEnabled } from "@/lib/env";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  const { error, next } = await searchParams;
  if (await currentUser()) redirect(safeNext(next));
  return (
    <main className="auth">
      <AuthForm mode="login" googleEnabled={googleEnabled()} initialError={error} next={safeNext(next)} />
    </main>
  );
}
