import Link from "next/link";
import type { User } from "@/lib/auth";
import { LogoutButton } from "./LogoutButton";
import { Icon, Mark } from "./Icon";
import { ThemeToggle } from "./ThemeToggle";

export function Logo({ light = false }: { light?: boolean }) {
  return (
    <Link href="/" className="logo" style={light ? { color: "#fff" } : undefined}>
      <Mark /> Guides
    </Link>
  );
}

export function AppShell({ user, children, active }: { user: User; children: React.ReactNode; active?: "guides" | "settings" }) {
  const initial = (user.name || user.email).trim()[0]?.toUpperCase() ?? "?";
  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <Logo />
          <nav className="nav">
            <Link href="/" className={active === "guides" ? "on" : undefined}>
              Guides
            </Link>
            <Link href="/settings" className={active === "settings" ? "on" : undefined}>
              Settings
            </Link>
          </nav>
          <Link href="/extension/connect" className="btn primary small">
            <Icon name="record" size={12} /> New recording
          </Link>
          <div className="user-menu">
            <ThemeToggle />
            <span className="avatar" title={user.email}>
              {initial}
            </span>
            <LogoutButton />
          </div>
        </div>
      </header>
      <main className="page">{children}</main>
    </>
  );
}
