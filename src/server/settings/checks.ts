import type { IntegrationType } from "@/lib/integration";
import { readSetting, removeSetting, writeSetting } from "./store";
import { normalizeArrBaseUrl } from "./url";

/**
 * The visible memory of a connection test.
 *
 * "Did this ever work?" is a question the settings card could not answer before
 * this module: the result sentence lived only in the action response and was
 * gone on reload. The stamp answers it without pretending the answer is current
 * — it is written in the past tense and never refreshed on page load, so a
 * service that died an hour ago still reads `Last check passed · 1 hour ago`.
 *
 * It is a stamp, not a status: no green dot, no "Connected", no polling. The
 * only writer is the test path, and `saveIntegration` clears it so a replaced
 * key or address cannot inherit the old result.
 */

export type CheckStamp = {
  ok: boolean;
  /** The version the app answered with, when it named one. */
  version: string | null;
  /** Epoch milliseconds. */
  at: number;
};

function stampKey(type: IntegrationType): string {
  return `arr.check.${type}`;
}

export function readCheckStamp(type: IntegrationType): CheckStamp | null {
  const raw = readSetting(stampKey(type));
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as { ok?: unknown; version?: unknown; at?: unknown };
    if (typeof parsed.ok !== "boolean" || typeof parsed.at !== "number") return null;
    return {
      ok: parsed.ok,
      version: typeof parsed.version === "string" && parsed.version ? parsed.version : null,
      at: parsed.at,
    };
  } catch {
    // A malformed row is a missing stamp, not a page error.
    return null;
  }
}

export function writeCheckStamp(
  type: IntegrationType,
  result: { ok: boolean; version?: string | null },
  now: number = Date.now(),
): void {
  const stamp: CheckStamp = {
    ok: result.ok,
    version: result.ok && result.version ? result.version : null,
    at: now,
  };
  writeSetting(stampKey(type), JSON.stringify(stamp));
}

export function clearCheckStamp(type: IntegrationType): void {
  removeSetting(stampKey(type));
}

/**
 * Whether a test described the saved row. A blank key and an address that
 * still matches the stored one means the server used the stored credential;
 * anything else is a rehearsal with typed values and must not be stamped.
 */
export function testUsedStoredRow(input: {
  secret: string;
  baseUrl: string;
  storedBaseUrl: string | null;
}): boolean {
  if (!input.storedBaseUrl) return false;
  if (input.secret.trim() !== "") return false;
  const normalized = normalizeArrBaseUrl(input.baseUrl);
  return normalized.ok && normalized.value === input.storedBaseUrl;
}

/** `just now`, `4 minutes ago`, `2 hours ago`, `3 days ago`. */
export function relativeTime(at: number, now: number = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 60) return "just now";

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;

  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

/**
 * The one line above an arr form. Null when there is no integration to talk
 * about — the `Current key: not set` line already says that.
 */
export function checkLine(
  stamp: CheckStamp | null,
  configured: boolean,
  now: number = Date.now(),
): string | null {
  if (!configured) return null;
  if (!stamp) return "Not tested yet";

  const when = relativeTime(stamp.at, now);
  if (!stamp.ok) return `Last check failed · ${when}`;
  return stamp.version ? `Last check passed · v${stamp.version} · ${when}` : `Last check passed · ${when}`;
}