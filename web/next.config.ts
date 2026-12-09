import type { NextConfig } from "next";

const security = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

const config: NextConfig = {
  output: "standalone",
  // pdfkit reads its font metrics from node_modules at runtime; sharp has native binaries.
  serverExternalPackages: ["pdfkit", "sharp"],
  poweredByHeader: false,
  async headers() {
    return [
      // Everything except the embed player refuses to be framed (clickjacking).
      { source: "/((?!embed/).*)", headers: [...security, { key: "X-Frame-Options", value: "DENY" }] },
      { source: "/embed/:path*", headers: [...security, { key: "Content-Security-Policy", value: "frame-ancestors *" }] },
    ];
  },
};

export default config;
