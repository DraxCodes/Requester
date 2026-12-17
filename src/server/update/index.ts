import { relativeTime } from "@/server/settings/checks";
import { readSetting, writeSetting } from "@/server/settings/store";

/**
 * Update availability, as one fact in the Instance block.
 *
 * The foundation council vetoed self-update and every watcher that could act:
 * this module reports, and the only thing it may write is one `app_setting` row
 * describing a check that actually ran. The user updates the container by hand.
 *
 * Two rules carry the honesty of the row:
 *
 * 1. The stamp holds the *feed's* version and when it was read — never a verdict.
 *    A verdict frozen at write time goes stale in both directions: after the
 *    operator upgrades the image, yesterday's "v1.4.0 available" would still be
 *    on screen. The comparison happens at render, against the running version.
 * 2. A check that could not run (no source, no comparable local version, an
 *    unusable URL) writes nothing and says so. A check that ran and failed *is*
 *    stamped: that bounds the retry to the freshness window and replaces a
 *    stale "up to date" with the truth.
 */

const SETTING_KEY = "update.check";
const FRESHNESS_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 2000;
const MAX_BYTES = 4096;

/**
 * A version the feed may name. Deliberately narrow: the string is rendered as
 * text under the admin's eyes, and anything that does not look like a version is
 * a failed check rather than an invitation to render whatever arrived.
 */
const VERSION_PATTERN = /^v?\d+(?:\.\d+)*(?:-[0-9A-Za-z.-]+)?$/;

export type ParsedVersion = {
  numbers: number[];
  prerelease: string | null;
};

export type UpdateStamp = {
  ok: boolean;
  /** The feed's version string, or null when the check failed. */
  latest: string | null;
  /** Epoch milliseconds. */
  at: number;
  /** The manifest this stamp describes; a different source does not inherit it. */
  source: string;
};

export type UpdateState =
  | "off"
  | "unversioned"
  | "bad-source"
  | "never"
  | "failed"
  | "current"
  | "available"
  | "ahead";

export type UpdateView = {
  state: UpdateState;
  line: string;
  /** Whether a "Check now" control belongs in the row. */
  canCheck: boolean;
  latest: string | null;
};

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export function parseVersion(value: string): ParsedVersion | null {
  const match = /^v?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?$/.exec(value.trim());
  if (!match) return null;

  const numbers = (match[1] ?? "").split(".").map(Number);
  if (numbers.some((number) => !Number.isSafeInteger(number) || number < 0)) return null;

  return { numbers, prerelease: match[2] ?? null };
}

/**
 * Numeric segments, missing ones counted as zero; a prerelease sorts below its
 * release. `null` means the pair is not comparable, and the caller must not
 * claim "up to date" from it.
 */
export function compareVersions(a: string, b: string): -1 | 0 | 1 | null {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return null;

  const segments = Math.max(left.numbers.length, right.numbers.length);
  for (let index = 0; index < segments; index += 1) {
    const one = left.numbers[index] ?? 0;
    const two = right.numbers[index] ?? 0;
    if (one !== two) return one < two ? -1 : 1;
  }

  if (left.prerelease === right.prerelease) return 0;
  if (left.prerelease === null) return 1;
  if (right.prerelease === null) return -1;

  const leftParts = left.prerelease.split(".");
  const rightParts = right.prerelease.split(".");
  const count = Math.max(leftParts.length, rightParts.length);
  for (let index = 0; index < count; index += 1) {
    if (index >= leftParts.length) return -1;
    if (index >= rightParts.length) return 1;
    const l = leftParts[index]!;
    const r = rightParts[index]!;
    if (l === r) continue;
    const lNum = /^\d+$/.test(l);
    const rNum = /^\d+$/.test(r);
    if (lNum && rNum) {
      const diff = Number(l) - Number(r);
      if (diff !== 0) return diff < 0 ? -1 : 1;
    } else if (lNum !== rNum) {
      return lNum ? -1 : 1;
    } else {
      return l < r ? -1 : 1;
    }
  }
  return 0;
}

export function readUpdateStamp(source: string): UpdateStamp | null {
  const raw = readSetting(SETTING_KEY);
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as {
      ok?: unknown;
      latest?: unknown;
      at?: unknown;
      source?: unknown;
    };
    if (
      typeof parsed.ok !== "boolean" ||
      typeof parsed.at !== "number" ||
      !Number.isFinite(parsed.at) ||
      parsed.source !== source
    ) {
      return null;
    }

    const latest =
      typeof parsed.latest === "string" && VERSION_PATTERN.test(parsed.latest)
        ? parsed.latest
        : null;
    // An "ok" stamp with no usable version is not a result to render.
    if (parsed.ok && !latest) return null;

    return { ok: parsed.ok, latest, at: parsed.at, source };
  } catch {
    // A malformed row is a missing stamp, not a page error.
    return null;
  }
}

export function writeUpdateStamp(stamp: UpdateStamp): void {
  writeSetting(SETTING_KEY, JSON.stringify(stamp));
}

/**
 * Why a configured manifest cannot be fetched, or null when it can.
 *
 * HTTPS, or HTTP on the loopback interface: the loopback form exists for the
 * capture stub, which is not a shipped configuration. The URL is env-only, so
 * this is the same trust boundary as the arr base URLs — but the response here
 * becomes a rendered verdict, so the scheme and redirect rules are explicit.
 */
export function manifestUrlProblem(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "not a URL";
  }

  if (url.protocol === "https:") return null;
  if (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    return null;
  }
  return "unsupported scheme or host";
}

/**
 * Read at most `limit` bytes. A `content-length` header is a hint from the same
 * untrusted host, so the cap is enforced on the stream itself.
 */
async function readCapped(response: Response, limit: number): Promise<string | null> {
  const body = response.body;
  if (!body) return null;

  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;

    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(Buffer.from(value));
  }

  return Buffer.concat(chunks).toString("utf8");
}

/**
 * One attempt. Returns the stamp it wrote, or null when no request was made
 * (an unusable URL must not leave a stamp claiming a check ran).
 */
export async function checkForUpdate(input: {
  url: string;
  now?: number;
  fetchImpl?: FetchLike;
}): Promise<UpdateStamp | null> {
  const url = input.url.trim();
  const now = input.now ?? Date.now();
  if (manifestUrlProblem(url)) return null;

  const fetchImpl = input.fetchImpl ?? fetch;
  let ok = false;
  let latest: string | null = null;

  try {
    const response = await fetchImpl(url, {
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
      headers: { accept: "application/json" },
    });

    if (response.ok) {
      const text = await readCapped(response, MAX_BYTES);
      if (text !== null) {
        const body = JSON.parse(text) as { version?: unknown };
        if (typeof body.version === "string") {
          const version = body.version.trim();
          if (VERSION_PATTERN.test(version)) {
            latest = version;
            ok = true;
          }
        }
      }
    } else {
      await response.body?.cancel().catch(() => undefined);
    }
  } catch {
    // Timeout, transport failure, a refused redirect or unreadable JSON all
    // mean the same thing to the operator: this check could not read the feed.
    ok = false;
    latest = null;
  }

  const stamp: UpdateStamp = { ok, latest, at: now, source: url };
  writeUpdateStamp(stamp);
  return stamp;
}

function displayVersion(latest: string): string {
  return latest.replace(/^v/i, "");
}

function describe(
  stamp: UpdateStamp | null,
  appVersion: string,
  now: number,
): UpdateView {
  if (!stamp) {
    return {
      state: "never",
      line: "Not checked yet · use Check now.",
      canCheck: true,
      latest: null,
    };
  }

  const when = relativeTime(stamp.at, now);
  if (!stamp.ok || !stamp.latest) {
    return {
      state: "failed",
      line: `Last check failed: could not read the update source · ${when}`,
      canCheck: true,
      latest: null,
    };
  }

  const order = compareVersions(stamp.latest, appVersion);
  if (order === null) {
    return {
      state: "failed",
      line: `Last check failed: could not read the update source · ${when}`,
      canCheck: true,
      latest: null,
    };
  }

  if (order > 0) {
    return {
      state: "available",
      line: `v${displayVersion(stamp.latest)} available · checked ${when}`,
      canCheck: true,
      latest: stamp.latest,
    };
  }
  if (order === 0) {
    return {
      state: "current",
      line: `Up to date · checked ${when}`,
      canCheck: true,
      latest: stamp.latest,
    };
  }
  return {
    state: "ahead",
    line: `Running a build newer than the published release · checked ${when}`,
    canCheck: true,
    latest: stamp.latest,
  };
}

/**
 * The page's only entry point. It never throws: every failure becomes a
 * sentence, and `/settings` renders whatever the stamp (or its absence) permits.
 */
export async function resolveUpdate(input: {
  manifestUrl: string | null;
  appVersion: string;
  now?: number;
  fetchImpl?: FetchLike;
  force?: boolean;
}): Promise<UpdateView> {
  const now = input.now ?? Date.now();

  if (!input.manifestUrl) {
    return {
      state: "off",
      line: "Not checked: no update source is set.",
      canCheck: false,
      latest: null,
    };
  }

  if (!parseVersion(input.appVersion)) {
    return {
      state: "unversioned",
      line: "Not compared: this build has no version number.",
      canCheck: false,
      latest: null,
    };
  }

  if (manifestUrlProblem(input.manifestUrl)) {
    return {
      state: "bad-source",
      line: "Not checked: the update source is not a usable address.",
      canCheck: false,
      latest: null,
    };
  }

  let stamp = readUpdateStamp(input.manifestUrl);
  const stale = !stamp || now - stamp.at >= FRESHNESS_MS;

  if (input.force || stale) {
    try {
      const checked = await checkForUpdate({
        url: input.manifestUrl,
        now,
        fetchImpl: input.fetchImpl,
      });
      if (checked) stamp = checked;
    } catch {
      // A database write failure must not take the settings page down; the old
      // stamp is still the most recent answer we have.
    }
  }

  return describe(stamp, input.appVersion, now);
}