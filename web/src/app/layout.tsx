import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Guides", template: "%s · Guides" },
  description: "Record a workflow, get a narrated step-by-step guide.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
