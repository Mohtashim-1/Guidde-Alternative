import Link from "next/link";

export default function NotFound() {
  return (
    <main className="auth">
      <div className="panel auth-card" style={{ textAlign: "center" }}>
        <h1 style={{ fontSize: 22 }}>Not found</h1>
        <p className="muted">This page doesn&apos;t exist, or it&apos;s private.</p>
        <Link href="/">Go to your guides</Link>
      </div>
    </main>
  );
}
