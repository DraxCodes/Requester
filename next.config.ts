import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["better-sqlite3", "@node-rs/argon2", "drizzle-orm"],
  poweredByHeader: false,
  reactStrictMode: true,
  // `next dev` rewrites a managed block in AGENTS.md on every boot. That file
  // belongs to the vendored workflow base here, and an append on each dev start
  // is drift nobody asked for.
  agentRules: false,
  // Next blocks its dev resources (including hot reload) when the browser's
  // origin is not one it knows, which is exactly the case when the dev server is
  // opened by a LAN name, a Tailscale name or an IP rather than localhost. The
  // hosts come from the environment so this file stays machine-independent.
  //
  // Next wants bare hostnames, so a value pasted from the URL bar is normalised:
  // scheme, path and port are dropped rather than silently failing to match. An
  // IPv6 literal keeps its brackets, because the colon there is the address.
  allowedDevOrigins: (process.env.DEV_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((origin) =>
      origin
        .trim()
        .replace(/^https?:\/\//i, "")
        .replace(/\/.*$/, "")
        .replace(/^(\[[^\]]+\]|[^:[\]]+):\d+$/, "$1")
        .toLowerCase(),
    )
    .filter(Boolean),
  async headers() {
    const isProd = process.env.NODE_ENV === "production";
    const scriptSrc = isProd
      ? "script-src 'self' 'unsafe-inline'"
      : "script-src 'self' 'unsafe-inline' 'unsafe-eval'";
    const csp = [
      "default-src 'self'",
      scriptSrc,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "frame-src https://www.youtube-nocookie.com",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; ");

    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Content-Security-Policy", value: csp },
        ],
      },
    ];
  },
};

export default nextConfig;