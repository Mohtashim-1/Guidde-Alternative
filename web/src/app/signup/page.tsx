import { redirect } from "next/navigation";
import { Logo } from "@/components/AppShell";
import { AuthForm } from "@/components/AuthForm";
import { currentUser, safeNext } from "@/lib/auth";
import { googleEnabled } from "@/lib/env";

export const metadata = { title: "Create account" };

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  if (await currentUser()) redirect(safeNext(next));
  return (
    <main className="auth">
      <aside className="auth-art">
        <Logo light />
        <div>
          <h2>Turn any workflow into a guide and a narrated video.</h2>
          <ul className="auth-points">
            <li>Record in Chrome: every click becomes a step</li>
            <li>AI writes the steps and the voiceover</li>
            <li>Share a link, embed it, or export PDF</li>
          </ul>
        </div>
        <p style={{ fontSize: 13, opacity: 0.7 }}>Self-hosted · your data stays yours</p>
      </aside>
      <div className="auth-main">
        <AuthForm mode="signup" googleEnabled={googleEnabled()} next={safeNext(next)} />
      </div>
    </main>
  );
}
