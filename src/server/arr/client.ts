import { listIntegrations, readIntegrationSecret, type IntegrationType } from "@/server/settings";
import type { RequestFailure } from "@/lib/request-copy";

/**
 * The one place that opens a socket to Radarr or Sonarr.
 *
 * `testIntegration` established the house rules and this file keeps them: the
 * origin comes from the integration row the admin saved (never from a caller),
 * paths are fixed strings, the API key travels in `X-Api-Key` and nowhere else,
 * redirects are errors so a proxy cannot send the key somewhere else, the
 * request has a deadline, and a failure is an enum — never a response body, a
 * URL or a key. Error bodies echo `attemptedValue`, internal paths and queue
 * internals; nothing here lets one out.
 */

/** Failures a caller has to distinguish. `unset` is decided above this file. */
export type ArrFailure = Exclude<RequestFailure, "unset">;

export type ArrReply<T> =
  | { ok: true; status: number; body: T }
  | { ok: false; failure: ArrFailure; status?: number; body?: unknown };

export type ArrDeps = {
  /** Injected by tests so every branch is deterministic and no port is opened. */
  fetchImpl?: typeof fetch;
  now?: () => number;
};

const TIMEOUT_MS = 5000;

export type ArrLocation = { type: IntegrationType; baseUrl: string; secret: string };

/**
 * The stored origin and plaintext key for one app.
 *
 * Two reads rather than one because they are deliberate seams: `listIntegrations`
 * is the masked DTO a screen may hold, `readIntegrationSecret` is the plaintext
 * that must never leave the server. Null means "no row" — the app is not
 * configured at all, which is a different sentence from "it did not answer".
 */
export function locate(type: IntegrationType): ArrLocation | null {
  const summary = listIntegrations().find((row) => row.type === type);
  if (!summary) return null;
  // An unreadable secret means ENCRYPTION_KEY changed: the row exists, the key
  // does not open, and asking arr with an empty header would read as "rejected".
  if (!summary.readable) return null;
  const secret = readIntegrationSecret(type);
  if (!secret) return null;
  return { type, baseUrl: summary.baseUrl, secret };
}

function failureForStatus(status: number): ArrFailure {
  if (status === 401 || status === 403) return "refused";
  if (status === 404) return "notfound";
  return "rejected";
}

async function readJson(response: Response): Promise<{ ok: true; value: unknown } | { ok: false }> {
  const text = await response.text();
  if (!text.trim()) return { ok: true, value: null };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

export async function arrRequest<T>(
  type: IntegrationType,
  path: string,
  init: { method?: "GET" | "POST" | "DELETE"; body?: unknown } = {},
  deps: ArrDeps = {},
): Promise<ArrReply<T>> {
  const location = locate(type);
  if (!location) return { ok: false, failure: "unconfigured" };

  const fetchImpl = deps.fetchImpl ?? fetch;
  const method = init.method ?? "GET";

  let response: Response;
  try {
    response = await fetchImpl(`${location.baseUrl}/api/v3${path}`, {
      method,
      headers: {
        "X-Api-Key": location.secret,
        accept: "application/json",
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    // Deliberately not logged here: the caller logs the reason, and the reason is
    // an enum. `error.name` is the only thing safe to read — the message can
    // carry the URL, and this fetch carries a key.
    const name = error instanceof Error ? error.name : "";
    const timeout = name === "TimeoutError" || name === "AbortError";
    return { ok: false, failure: "unreachable", body: timeout ? "timeout" : undefined };
  }

  const parsed = await readJson(response);
  if (!response.ok) {
    return {
      ok: false,
      failure: failureForStatus(response.status),
      status: response.status,
      // Kept only so a caller can recognise arr's own "already added" validation;
      // it is never rendered and never logged.
      body: parsed.ok ? parsed.value : null,
    };
  }

  // An HTTP 200 HTML login/proxy page or empty GET body must never pass as valid JSON.
  if (!parsed.ok || (method === "GET" && parsed.value === null)) {
    return { ok: false, failure: "rejected", status: response.status };
  }

  return { ok: true, status: response.status, body: parsed.value as T };
}

/**
 * Does this validation body say "already added"?
 *
 * Both apps answer a duplicate add with 400 and an array of
 * `{ propertyName, errorMessage, errorCode }` — measured, not assumed:
 * `MovieExistsValidator` on Radarr 5.3.6 and `SeriesExistsValidator` on Sonarr
 * 3.0.10. This is the one place a body is inspected, and it produces a boolean.
 */
/**
 * Take this title's active download off the client, before its record is
 * removed from arr.
 *
 * Measured on Radarr 5.3.6: `DELETE /movie/{id}` forgets the film but leaves
 * the grab running in the download client, so a "cancelled" request still burns
 * bandwidth and still lands on disk. `removeFromClient=true` is what actually
 * stops it. A queue read that fails is not fatal: the record removal that
 * follows is still the answer the person asked for.
 */
export async function clearQueue(
  type: IntegrationType,
  idField: "movieId" | "seriesId",
  arrId: number,
  deps: ArrDeps = {},
): Promise<void> {
  const query = await arrRequest<unknown>(type, `/queue?page=1&pageSize=100&${idField}s=${arrId}`, {}, deps);
  if (!query.ok) return;

  for (const entry of asArray(asRecord(query.body)?.records) ?? []) {
    const record = asRecord(entry);
    if (!record) continue;
    // Older Radarr/Sonarr versions ignore movieIds/seriesIds and return the full queue.
    if (numberField(record, idField) !== arrId) continue;
    const queueId = numberField(record, "id");
    if (queueId === null) continue;
    await arrRequest<unknown>(
      type,
      `/queue/${queueId}?removeFromClient=true&blocklist=false`,
      { method: "DELETE" },
      deps,
    );
  }
}

export function isAlreadyAdded(body: unknown): boolean {
  if (!Array.isArray(body)) return false;
  return body.some((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const code = (entry as { errorCode?: unknown }).errorCode;
    return typeof code === "string" && code.endsWith("ExistsValidator");
  });
}

/** A response that arrived but is not the shape this app can use. */
export function asArray(body: unknown): unknown[] | null {
  return Array.isArray(body) ? body : null;
}

export function asRecord(body: unknown): Record<string, unknown> | null {
  return body && typeof body === "object" && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : null;
}

export function numberField(record: Record<string, unknown>, key: string): number | null {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function booleanField(record: Record<string, unknown>, key: string): boolean {
  return record[key] === true;
}