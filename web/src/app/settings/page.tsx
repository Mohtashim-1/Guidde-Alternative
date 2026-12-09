import { AppShell } from "@/components/AppShell";
import { TokensPanel } from "@/components/TokensPanel";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { user } = await requireUser("/settings");
  const tokens = await sql<{ id: string; name: string; last_used_at: Date | null; created_at: Date }[]>`
    SELECT id, name, last_used_at, created_at FROM api_tokens WHERE user_id = ${user.id} ORDER BY created_at DESC`;
  return (
    <AppShell user={user}>
      <div style={{ maxWidth: 720, display: "grid", gap: 20 }}>
        <h1 style={{ fontSize: 24 }}>Settings</h1>
        <section className="panel section">
          <h3>Account</h3>
          <p style={{ margin: 0 }}>
            {user.name ? `${user.name} · ` : ""}
            {user.email}
          </p>
        </section>
        <TokensPanel
          appUrl={env.appUrl}
          initial={tokens.map((t) => ({
            id: t.id,
            name: t.name,
            created_at: new Date(t.created_at).toISOString(),
            last_used_at: t.last_used_at ? new Date(t.last_used_at).toISOString() : null,
          }))}
        />
      </div>
    </AppShell>
  );
}
