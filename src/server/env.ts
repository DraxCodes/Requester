import { randomBytes } from "node:crypto";

/**
 * Environment loading.
 *
 * Deliberately lazy: `next build` collects page data in environments that have no
 * secrets, so a module-level throw would make the floor red for the wrong reason.
 *
 * Production is strict. Nothing falls back to a default secret when
 * NODE_ENV === "production" — a container without real secrets refuses to boot,
 * which is the whole point of encrypting integration keys at rest.
 */

export type Env = {
  nodeEnv: "development" | "test" | "production";
  baseUrl: string;
  authSecret: string;
  encryptionKey: string;
  databasePath: string;
  trustedOrigins: string[];
  appVersion: string;
  /**
   * The operator's release manifest, or null when no update source is set. A
   * URL here is never built from a request; see `src/server/update`.
   */
  updateManifestUrl: string | null;
  /** Optional webhook for "it's ready" messages; the Settings field wins. */
  notifyWebhookUrl: string | null;
};

let cached: Env | null = null;
let warnedEphemeral = false;

function required(name: string): string {
  const value = process.env[name];
  if (!value || value.length === 0) {
    throw new Error(
      `Missing ${name}. Copy .env.example to .env and run the generation commands documented there.`,
    );
  }
  return value;
}

function ephemeral(name: string): string {
  if (!warnedEphemeral) {
    warnedEphemeral = true;
    process.stderr.write(
      `[requester] ${name} is unset outside production; using an ephemeral value. ` +
        "Sessions and encrypted secrets will not survive a restart.\n",
    );
  }
  return randomBytes(32).toString("hex");
}

export function loadEnv(): Env {
  if (cached) return cached;

  const rawNodeEnv = process.env.NODE_ENV ?? "development";
  const nodeEnv =
    rawNodeEnv === "production" || rawNodeEnv === "test" ? rawNodeEnv : "development";
  const production = nodeEnv === "production";

  const baseUrl = process.env.BASE_URL ?? "http://localhost:3000";
  // Fail fast on a malformed URL rather than issuing cookies for one.
  new URL(baseUrl);

  const authSecret = production ? required("BETTER_AUTH_SECRET") : (process.env.BETTER_AUTH_SECRET ?? ephemeral("BETTER_AUTH_SECRET"));
  const encryptionKey = production ? required("ENCRYPTION_KEY") : (process.env.ENCRYPTION_KEY ?? ephemeral("ENCRYPTION_KEY"));

  if (production) {
    if (authSecret.length < 32) throw new Error("BETTER_AUTH_SECRET must be at least 32 characters.");
    if (encryptionKey.length < 32) throw new Error("ENCRYPTION_KEY must be at least 32 characters.");
  }

  const extraOrigins = (process.env.TRUSTED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  cached = {
    nodeEnv,
    baseUrl,
    authSecret,
    encryptionKey,
    databasePath: process.env.DATABASE_PATH ?? (production ? "/data/requester.db" : "./data/requester.db"),
    trustedOrigins: Array.from(new Set([baseUrl, ...extraOrigins])),
    appVersion: process.env.APP_VERSION ?? "dev",
    updateManifestUrl: process.env.UPDATE_MANIFEST_URL?.trim() || null,
    notifyWebhookUrl: process.env.NOTIFY_WEBHOOK_URL?.trim() || null,
  };

  return cached;
}

/** Test-only: clears the memoised env so a suite can re-read overrides. */
export function resetEnvCache() {
  cached = null;
  warnedEphemeral = false;
}