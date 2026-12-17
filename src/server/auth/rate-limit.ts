/**
 * In-memory sliding-window rate limiter for sign-in attempts, plus safe login
 * redirect validation.
 *
 * Stored on globalThis so Next.js dev HMR keeps the window intact, and strictly
 * bounded in both time (WINDOW_MS) and key count (MAX_KEYS) so a flood of
 * random keys cannot exhaust memory.
 */

export const LOGIN_RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
export const LOGIN_RATE_LIMIT_MAX_ATTEMPTS = 10;
export const LOGIN_RATE_LIMIT_MESSAGE = "Too many sign-in attempts. Wait a few minutes and try again.";
const MAX_KEYS = 10_000;

type GlobalWithRateLimit = typeof globalThis & {
  __requesterLoginAttempts?: Map<string, number[]>;
};

const globalForRateLimit = globalThis as GlobalWithRateLimit;

function store(): Map<string, number[]> {
  if (!globalForRateLimit.__requesterLoginAttempts) {
    globalForRateLimit.__requesterLoginAttempts = new Map();
  }
  return globalForRateLimit.__requesterLoginAttempts;
}

function pruneKey(map: Map<string, number[]>, key: string, cutoff: number): number[] {
  const existing = map.get(key);
  if (!existing || existing.length === 0) return [];
  const active = existing.filter((ts) => ts > cutoff);
  if (active.length === 0) {
    map.delete(key);
    return [];
  }
  if (active.length !== existing.length) {
    map.set(key, active);
  }
  return active;
}

function pruneStore(map: Map<string, number[]>, cutoff: number) {
  for (const [key, timestamps] of map.entries()) {
    const active = timestamps.filter((ts) => ts > cutoff);
    if (active.length === 0) {
      map.delete(key);
    } else if (active.length !== timestamps.length) {
      map.set(key, active);
    }
  }

  while (map.size >= MAX_KEYS) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

export function clientIpFromHeaders(headers: Headers): string {
  for (const header of ["cf-connecting-ip", "x-real-ip", "x-forwarded-for"]) {
    const raw = headers.get(header);
    if (!raw) continue;
    const first = raw.split(",")[0]?.trim();
    if (first) return first;
  }
  return "unknown";
}

/**
 * Checks whether both IP and email are under the sliding-window limit, and if
 * allowed, records the attempt timestamp in both buckets.
 */
export function checkAndRecordLoginAttempt(input: {
  ip: string;
  email: string;
  now?: number;
}): boolean {
  const now = input.now ?? Date.now();
  const cutoff = now - LOGIN_RATE_LIMIT_WINDOW_MS;
  const map = store();

  const ipKey = `ip:${input.ip}`;
  const emailKey = `email:${input.email.trim().toLowerCase()}`;

  const ipAttempts = pruneKey(map, ipKey, cutoff);
  const emailAttempts = pruneKey(map, emailKey, cutoff);

  if (
    ipAttempts.length >= LOGIN_RATE_LIMIT_MAX_ATTEMPTS ||
    emailAttempts.length >= LOGIN_RATE_LIMIT_MAX_ATTEMPTS
  ) {
    return false;
  }

  if (map.size >= MAX_KEYS) {
    pruneStore(map, cutoff);
  }

  // Delete before set so insertion order acts as LRU for eviction.
  map.delete(ipKey);
  map.set(ipKey, [...ipAttempts, now]);
  map.delete(emailKey);
  map.set(emailKey, [...emailAttempts, now]);
  return true;
}

/** Test-only: clears all recorded sign-in attempt windows. */
export function resetLoginRateLimit() {
  globalForRateLimit.__requesterLoginAttempts?.clear();
}

/**
 * Validates `?next=` so post-login redirects stay on this origin and never
 * bounce back onto `/login`.
 */
export function safeLoginNext(raw: unknown): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return "/";
  const trimmed = value.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return "/";
  }
  if (/[\r\n\\]/.test(trimmed)) return "/";

  let parsed: URL;
  try {
    parsed = new URL(trimmed, "http://localhost");
  } catch {
    return "/";
  }
  if (parsed.origin !== "http://localhost") return "/";
  if (parsed.pathname === "/login" || parsed.pathname.startsWith("/login/")) return "/";
  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}
