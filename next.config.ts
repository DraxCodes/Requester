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
};

export default nextConfig;