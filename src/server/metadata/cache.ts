import { and, eq } from "drizzle-orm";
import { getDb } from "@/server/db";
import { mediaCache, shelf } from "@/server/db/schema";
import type { MediaType, ShelfTitle } from "./types";

/**
 * The TTL cache behind the shelf.
 *
 * Two levels, because they answer different questions:
 *
 * - `shelf` is the ordered list: which titles, in what order, fetched when. Its
 *   age is the freshness signal, so a restart renders the same wall and a TMDB
 *   outage still shows the last good one.
 * - `media_cache` is per-title metadata, keyed by `(tmdbId, mediaType)`. It is a
 *   cache; deleting a row costs a refetch and nothing else.
 *
 * Six hours is short enough that "trending this week" does not sit on last
 * month's list, and long enough that a family browsing all evening makes one
 * upstream call.
 */

const SHELF_ID = "trending-week";
/**
 * The snapshot's fixed id. `scripts/seed.mjs` writes the same literal in SQL
 * (it cannot import this module), so the two must move together — the capture
 * run's "15 posters" assertion is what catches a mismatch.
 */
export const SHELF_TTL_MS = 6 * 60 * 60 * 1000;

export type ShelfKey = { tmdbId: number; mediaType: MediaType };

export type ShelfSnapshot = {
  items: ShelfKey[];
  fetchedAt: Date;
};

function isMediaType(value: unknown): value is MediaType {
  return value === "movie" || value === "tv";
}

function isShelfKey(value: unknown): value is ShelfKey {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return typeof item.tmdbId === "number" && isMediaType(item.mediaType);
}

function isShelfTitle(value: unknown): value is ShelfTitle {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.tmdbId === "number" &&
    isMediaType(item.mediaType) &&
    typeof item.title === "string" &&
    (item.posterPath === null || typeof item.posterPath === "string")
  );
}

export function readShelfSnapshot(): ShelfSnapshot | null {
  const row = getDb().select().from(shelf).where(eq(shelf.id, SHELF_ID)).get();
  if (!row) return null;

  try {
    const parsed: unknown = JSON.parse(row.items);
    if (!Array.isArray(parsed)) return null;
    return { items: parsed.filter(isShelfKey), fetchedAt: row.fetchedAt };
  } catch {
    return null;
  }
}

/** Titles for the snapshot's keys, in the snapshot's order, skipping misses. */
export function readCachedTitles(items: readonly ShelfKey[]): ShelfTitle[] {
  const db = getDb();
  return items.flatMap((item) => {
    const row = db
      .select()
      .from(mediaCache)
      .where(and(eq(mediaCache.tmdbId, item.tmdbId), eq(mediaCache.mediaType, item.mediaType)))
      .get();
    if (!row) return [];

    try {
      const parsed: unknown = JSON.parse(row.payload);
      return isShelfTitle(parsed) ? [parsed] : [];
    } catch {
      return [];
    }
  });
}

/** Writes the list and its titles together, so a crash cannot leave half a wall. */
export function writeShelfSnapshot(titles: readonly ShelfTitle[], fetchedAt: Date): void {
  const db = getDb();
  db.transaction((tx) => {
    for (const title of titles) {
      tx.insert(mediaCache)
        .values({
          tmdbId: title.tmdbId,
          mediaType: title.mediaType,
          payload: JSON.stringify(title),
          fetchedAt,
        })
        .onConflictDoUpdate({
          target: [mediaCache.tmdbId, mediaCache.mediaType],
          set: { payload: JSON.stringify(title), fetchedAt },
        })
        .run();
    }

    const items = JSON.stringify(titles.map(({ tmdbId, mediaType }) => ({ tmdbId, mediaType })));
    tx.insert(shelf)
      .values({ id: SHELF_ID, items, fetchedAt })
      .onConflictDoUpdate({ target: shelf.id, set: { items, fetchedAt } })
      .run();
  });
}

/**
 * Drops the snapshot so the next render refetches. The per-title rows stay:
 * they are a cache, and a refetch simply refreshes the ones it needs.
 *
 * This lives here, not at the call site, so the snapshot's row id and lifecycle
 * stay inside the module that owns them — a caller should not know `SHELF_ID`.
 */
export function clearShelfSnapshot(): void {
  getDb().delete(shelf).where(eq(shelf.id, SHELF_ID)).run();
}