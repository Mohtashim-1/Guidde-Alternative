import Link from "next/link";
import type { User } from "@/lib/auth";
import { LogoutButton } from "./LogoutButton";

export function Logo() {
  return (
    <Link href="/" className="logo">
      <span className="logo-mark">▶</span> Guides
    </Link>
  );
}

export function AppShell({ user, children }: { user: User; children: React.ReactNode }) {
  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <Logo />
          <nav className="nav">
            <Link href="/">Guides</Link>
            <Link href="/settings">Settings</Link>
          </nav>
          <span className="muted" style={{ fontSize: 13 }}>
            {user.email}
          </span>
          <LogoutButton />
        </div>
      </header>
      <main className="page">{children}</main>
    </>
  );
}
