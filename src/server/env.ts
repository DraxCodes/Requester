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

type GlobalWithEnv = typeof globalThis & {
  __requesterEnv?: Env;
  __requesterEphemeralSecrets?: Map<string, string>;
  __requesterWarnedEphemeral?: Set<string>;
};

const globalForEnv = globalThis as GlobalWithEnv;

function ephemeral(name: string): string {
  const secrets = (globalForEnv.__requesterEphemeralSecrets ??= new Map<string, string>());
  const existing = secrets.get(name);
  if (existing) return existing;

  const warned = (globalForEnv.__requesterWarnedEphemeral ??= new Set<string>());
  if (!warned.has(name)) {
    warned.add(name);
    process.stderr.write(
      `[requester] ${name} is unset outside production; using an ephemeral value. ` +
        "Sessions and encrypted secrets will not survive a restart.\n",
    );
  }
  const value = randomBytes(32).toString("hex");
  secrets.set(name, value);
  return value;
}

function readSecret(name: string, production: boolean): string {
  const trimmed = process.env[name]?.trim() ?? "";
  if (!trimmed) {
    if (production) {
      throw new Error(
        `Missing ${name}. Copy .env.example to .env and run the generation commands documented there.`,
      );
    }
    return ephemeral(name);
  }
  if (production && trimmed.length < 32) {
    throw new Error(`${name} must be at least 32 characters.`);
  }
  return trimmed;
}

function normalizeOrigin(raw: string, varName: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid ${varName} entry: "${raw}".`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`${varName} entries must use http:// or https://.`);
  }
  return parsed.origin;
}

export function loadEnv(): Env {
  if (globalForEnv.__requesterEnv) return globalForEnv.__requesterEnv;

  const rawNodeEnv = process.env.NODE_ENV ?? "development";
  const nodeEnv =
    rawNodeEnv === "production" || rawNodeEnv === "test" ? rawNodeEnv : "development";
  const production = nodeEnv === "production";

  const rawBaseUrl = process.env.BASE_URL?.trim();
  const baseUrl = (rawBaseUrl || "http://localhost:3000").replace(/\/+$/, "");
  // Fail fast on a malformed URL rather than issuing cookies for one.
  const baseOrigin = normalizeOrigin(baseUrl, "BASE_URL");

  const authSecret = readSecret("BETTER_AUTH_SECRET", production);
  const encryptionKey = readSecret("ENCRYPTION_KEY", production);

  const extraOrigins = (process.env.TRUSTED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map((origin) => normalizeOrigin(origin, "TRUSTED_ORIGINS"));

  globalForEnv.__requesterEnv = {
    nodeEnv,
    baseUrl,
    authSecret,
    encryptionKey,
    databasePath:
      process.env.DATABASE_PATH?.trim() || (production ? "/data/requester.db" : "./data/requester.db"),
    trustedOrigins: Array.from(new Set([baseOrigin, ...extraOrigins])),
    appVersion: process.env.APP_VERSION?.trim() || "dev",
    updateManifestUrl: process.env.UPDATE_MANIFEST_URL?.trim() || null,
    notifyWebhookUrl: process.env.NOTIFY_WEBHOOK_URL?.trim() || null,
  };

  return globalForEnv.__requesterEnv;
}

/** Test-only: clears the memoised env so a suite can re-read overrides. */
export function resetEnvCache() {
  globalForEnv.__requesterEnv = undefined;
  globalForEnv.__requesterEphemeralSecrets = undefined;
  globalForEnv.__requesterWarnedEphemeral = undefined;
}