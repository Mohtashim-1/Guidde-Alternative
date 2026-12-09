import { AppShell } from "@/components/AppShell";
import { ConnectExtension } from "@/components/ConnectExtension";
import { requireUser } from "@/lib/auth";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connect the extension" };

export default async function ConnectPage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const { from } = await searchParams;
  const { user } = await requireUser(from === "extension" ? "/extension/connect?from=extension" : "/extension/connect");
  return (
    <AppShell user={user}>
      <ConnectExtension appUrl={env.appUrl} fromExtension={from === "extension"} />
    </AppShell>
  );
}
