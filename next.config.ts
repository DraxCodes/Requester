import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["better-sqlite3", "@node-rs/argon2", "drizzle-orm"],
  poweredByHeader: false,
  reactStrictMode: true,
};

export default nextConfig;