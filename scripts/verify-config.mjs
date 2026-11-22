/**
 * Shared configuration for the reproducible verification run.
 *
 * Everything here is throwaway and localhost-only. The secrets are fixed rather
 * than random so a capture run is reproducible, and they are named so nobody can
 * mistake them for real ones — the app only ever sees them because capture passes
 * them to the server process it starts itself.
 */

import { join } from "node:path";

const port = process.env.CAPTURE_PORT ?? "3100";

export const PORT = Number(port);
export const BASE_URL = `http://localhost:${port}`;

export const DB_DIR = join(process.cwd(), "data", "verify");
export const DB_PATH = join(DB_DIR, "requester.db");
export const EVIDENCE_DIR = join(process.cwd(), "docs", "evidence");

export const WIDTHS = [375, 900];
export const THEMES = ["dark", "light"];

/** Long on purpose: proves the header truncates instead of overflowing. */
export const ADMIN = {
  name: "Alexandra Whitmore",
  email: "verify@requester.test",
  password: "verify-only-password",
};

export const VERIFY_AUTH_SECRET = "verify-only-auth-secret-0123456789abcdef0123456789";
export const VERIFY_ENCRYPTION_KEY = "verify-only-encryption-key0123456789abcdef01234567";

export function serverEnv() {
  return {
    ...process.env,
    NODE_ENV: "production",
    PORT: String(PORT),
    BASE_URL,
    DATABASE_PATH: DB_PATH,
    BETTER_AUTH_SECRET: VERIFY_AUTH_SECRET,
    ENCRYPTION_KEY: VERIFY_ENCRYPTION_KEY,
    APP_VERSION: "0.1.0-verify",
    NEXT_TELEMETRY_DISABLED: "1",
  };
}