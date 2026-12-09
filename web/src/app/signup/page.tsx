import { redirect } from "next/navigation";
import { AuthForm } from "@/components/AuthForm";
import { currentUser, safeNext } from "@/lib/auth";
import { googleEnabled } from "@/lib/env";

export const metadata = { title: "Create account" };

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  if (await currentUser()) redirect(safeNext(next));
  return (
    <main className="auth">
      <AuthForm mode="signup" googleEnabled={googleEnabled()} next={safeNext(next)} />
    </main>
  );
}
