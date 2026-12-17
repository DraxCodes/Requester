import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { availabilityKey } from "@/lib/library";
import { getDb } from "@/server/db";
import { arrPresence, integration, request } from "@/server/db/schema";
import type { MediaType } from "@/server/metadata";
import { listIntegrations } from "@/server/settings";
import {
  arrRequest,
  asArray,
  asRecord,
  numberField,
  type ArrDeps,
  type ArrFailure,
} from "./client";

/**
 * What arr already manages, as a cheap index.
 *
 * The poster card cannot ask Radarr or Sonarr anything: twenty cards would be
 * twenty sockets, and a page render that waits on arr is the rule lane 2 wrote
 * down to avoid. So the whole library is read once per app per TTL, and cards
 * read SQLite.
 *
 * The title page does not depend on this index. Its probe is precise and finds
 * a title whether or not the snapshot has caught up; the index only makes the
 * *cards* cheap. A stale index costs a card tag, never a wrong request.
 *
 * This module is not the request path: `radarr.ts` / `sonarr.ts` still own
 * lookup, add and readiness.
 */

export const ARR_PRESENCE_TTL_MS = 5 * 60_000;

export type ArrPresenceRow = { arrId: number; tmdbId: number };

/**
 * One `/movie` or `/series` body, reduced to the identity the app keys by.
 *
 * Both arrs put TMDB ids on the title record; a row without one is skipped
 * rather than guessed. Duplicates by TMDB id collapse, so a server that repeats
 * a title cannot make the unique index abort the snapshot.
 */
export function parseArrPresence(body: unknown): ArrPresenceRow[] {
  const byTmdb = new Map<number, ArrPresenceRow>();
  for (const entry of asArray(body) ?? []) {
    const record = asRecord(entry);
    if (!record) continue;
    const arrId = numberField(record, "id");
    const tmdbId = numberField(record, "tmdbId");
    if (arrId === null || arrId <= 0 || tmdbId === null || tmdbId <= 0) continue;
    byTmdb.set(tmdbId, { arrId, tmdbId });
  }
  return [...byTmdb.values()];
}

export async function fetchArrPresence(
  type: "radarr" | "sonarr",
  deps: ArrDeps = {},
): Promise<{ ok: true; rows: ArrPresenceRow[] } | { ok: false; failure: ArrFailure }> {
  const path = type === "radarr" ? "/movie" : "/series";
  const reply = await arrRequest<unknown>(type, path, {}, deps);
  if (!reply.ok) return { ok: false, failure: reply.failure };
  if (!Array.isArray(reply.body)) return { ok: false, failure: "rejected" };
  return { ok: true, rows: parseArrPresence(reply.body) };
}

export type PresenceSyncOutcome =
  | { ok: true; titles: number; checkedAt: Date }
  | { ok: false; failure: ArrFailure };

/**
 * Replace one app's presence rows in one transaction.
 *
 * All-or-nothing for the rows, like the Sonarr vault snapshot: a failed read
 * keeps the previous index and records only an enum. `presenceCheckedAt` is
 * stamped on the failure too, which is what stops a dead arr being retried on
 * every page view.
 */
export async function syncArrPresence(
  type: "radarr" | "sonarr",
  deps: ArrDeps = {},
): Promise<PresenceSyncOutcome> {
  const summary = listIntegrations().find((row) => row.type === type) ?? null;
  if (!summary || !summary.readable) return { ok: false, failure: "unconfigured" };

  const fetched = await fetchArrPresence(type, deps);
  const checkedAt = new Date(deps.now?.() ?? Date.now());

  if (!fetched.ok) {
    getDb()
      .update(integration)
      .set({ presenceCheckedAt: checkedAt, presenceError: fetched.failure })
      .where(eq(integration.id, summary.id))
      .run();
    return { ok: false, failure: fetched.failure };
  }

  const mediaType: MediaType = type === "radarr" ? "movie" : "tv";
  const rows = new Map(fetched.rows.map((row) => [row.tmdbId, row]));

  getDb().transaction((tx) => {
    tx.delete(arrPresence)
      .where(and(eq(arrPresence.integrationId, summary.id), eq(arrPresence.mediaType, mediaType)))
      .run();

    for (const row of rows.values()) {
      tx.insert(arrPresence)
        .values({
          id: randomUUID(),
          integrationId: summary.id,
          mediaType,
          tmdbId: row.tmdbId,
          arrId: row.arrId,
          seenAt: checkedAt,
        })
        .run();
    }

    tx.update(integration)
      .set({ presenceCheckedAt: checkedAt, presenceError: null })
      .where(eq(integration.id, summary.id))
      .run();
  });

  return { ok: true, titles: rows.size, checkedAt };
}

let inFlight: Promise<void> | null = null;

/**
 * Refresh whichever index is older than the TTL.
 *
 * Called from `after()` on the pages that draw cards: the response has already
 * been sent, so a five-second arr read cannot slow the page. The in-flight
 * promise collapses two pages arriving together into one read, and a failure is
 * retried no sooner than the next TTL.
 */
export function ensureArrPresenceFresh(deps: ArrDeps = {}): Promise<void> {
  if (inFlight) return inFlight;

  const now = deps.now?.() ?? Date.now();

  inFlight = (async () => {
    for (const type of ["radarr", "sonarr"] as const) {
      const row = getDb()
        .select({ id: integration.id, checkedAt: integration.presenceCheckedAt })
        .from(integration)
        .where(eq(integration.type, type))
        .get();
      if (!row) continue;

      const last = row.checkedAt?.getTime() ?? 0;
      if (now - last < ARR_PRESENCE_TTL_MS) continue;

      await syncArrPresence(type, deps);
    }
  })().finally(() => {
    // `.finally` (not an inner `try/finally`) matters: a run with nothing to
    // refresh settles synchronously, and an inner `finally` would clear the
    // field *before* the assignment below put the resolved promise back.
    inFlight = null;
  });

  return inFlight;
}

/**
 * The card's one batch read: `(mediaType, tmdbId)` in, the keys in arr out.
 *
 * Two sources, both SQLite: the refreshed library index, and a request row
 * that already carries an `arr_id` (the app's own proof that arr accepted a
 * title). The second is what makes a card agree with a chip the moment a
 * request lands, without waiting for the next snapshot.
 *
 * Sparse, exactly like `availabilityForTitles`: a title that is not in arr has
 * no entry, so "not tracked" and "never synced" cannot look different.
 */
export function arrPresenceForTitles(
  titles: Array<{ mediaType: MediaType; tmdbId: number }>,
): Set<string> {
  const keys = new Set<string>();
  const idsByType = new Map<MediaType, Set<number>>([
    ["movie", new Set()],
    ["tv", new Set()],
  ]);

  for (const title of titles) idsByType.get(title.mediaType)?.add(title.tmdbId);

  const db = getDb();
  for (const [mediaType, ids] of idsByType) {
    if (ids.size === 0) continue;

    const tracked = db
      .select({ tmdbId: arrPresence.tmdbId })
      .from(arrPresence)
      .where(and(eq(arrPresence.mediaType, mediaType), inArray(arrPresence.tmdbId, [...ids])))
      .all();
    for (const row of tracked) keys.add(availabilityKey(mediaType, row.tmdbId));

    const accepted = db
      .select({ tmdbId: request.tmdbId })
      .from(request)
      .where(
        and(
          eq(request.mediaType, mediaType),
          isNotNull(request.arrId),
          inArray(request.status, ["requested", "downloading", "ready"]),
          inArray(request.tmdbId, [...ids]),
        ),
      )
      .all();
    for (const row of accepted) keys.add(availabilityKey(mediaType, row.tmdbId));
  }

  return keys;
}