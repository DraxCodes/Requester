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
};

export default nextConfig;