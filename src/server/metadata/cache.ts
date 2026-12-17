import { and, eq, inArray } from "drizzle-orm";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import type { RunResult } from "better-sqlite3";
import { getDb } from "@/server/db";
import { mediaCache, seasonCache, shelf } from "@/server/db/schema";
import type * as schema from "@/server/db/schema";
import type { MediaType, RowId, SeasonDetail, ShelfTitle } from "./types";

/**
 * The TTL cache behind the shelf and the browse rows.
 *
 * Two levels, because they answer different questions:
 *
 * - `shelf` is a list snapshot: which titles, in what order, fetched when. Its
 *   id is the row id (`trending-week`, `films-upcoming`, `series-on-air`), so
 *   one table holds every row and each row goes stale on its own. Its age is
 *   the freshness signal, so a restart renders the same wall and a TMDB outage
 *   still shows the last good one.
 * - `media_cache` is per-title metadata, keyed by `(tmdbId, mediaType)`. It is
 *   a cache; deleting a row costs a refetch and nothing else. A list payload
 *   holds the card fields; a detail visit merges the rest into the same row, so
 *   the two never disagree about a title or a poster.
 *
 * Six hours is short enough that "trending this week" does not sit on last
 * month's list, and long enough that a family browsing all evening makes one
 * upstream call per row.
 */

export const SHELF_TTL_MS = 6 * 60 * 60 * 1000;

export type ShelfKey = { tmdbId: number; mediaType: MediaType };

export type ShelfSnapshot = {
  items: ShelfKey[];
  fetchedAt: Date;
};

export type CachedTitle = { title: ShelfTitle; fetchedAt: Date };

export type CachedSeason = { season: SeasonDetail; fetchedAt: Date };

/**
 * Episodes move weekly at most, so the title's six hours are right for them
 * too. The constant is separate because it is a different policy: a season row
 * is replaced wholesale, while a title row merges.
 */
export const SEASON_TTL_MS = SHELF_TTL_MS;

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

/**
 * A season row is only usable when it still has the shape the page reads.
 * Anything else is a miss, never a render: a half-parsed payload would put
 * `undefined` in front of a person and call it data.
 */
function isSeasonDetail(value: unknown): value is SeasonDetail {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.seasonNumber === "number" &&
    typeof item.name === "string" &&
    Array.isArray(item.episodes)
  );
}

export function readRowSnapshot(rowId: RowId): ShelfSnapshot | null {
  const row = getDb().select().from(shelf).where(eq(shelf.id, rowId)).get();
  if (!row) return null;

  try {
    const parsed: unknown = JSON.parse(row.items);
    if (!Array.isArray(parsed)) return null;
    return { items: parsed.filter(isShelfKey), fetchedAt: row.fetchedAt };
  } catch {
    return null;
  }
}

/** Titles for a snapshot's keys, in the snapshot's order, skipping misses. */
export function readCachedTitles(items: readonly ShelfKey[]): ShelfTitle[] {
  if (items.length === 0) return [];
  const db = getDb();
  const ids = [...new Set(items.map((item) => item.tmdbId))];
  const rows = db.select().from(mediaCache).where(inArray(mediaCache.tmdbId, ids)).all();

  const byKey = new Map<string, ShelfTitle>();
  for (const row of rows) {
    try {
      const parsed: unknown = JSON.parse(row.payload);
      if (isShelfTitle(parsed)) byKey.set(`${row.mediaType}:${row.tmdbId}`, parsed);
    } catch {
      // Skip malformed rows.
    }
  }

  return items.flatMap((item) => {
    const found = byKey.get(`${item.mediaType}:${item.tmdbId}`);
    return found ? [found] : [];
  });
}

export function readTitle(mediaType: MediaType, tmdbId: number): CachedTitle | null {
  const row = getDb()
    .select()
    .from(mediaCache)
    .where(and(eq(mediaCache.tmdbId, tmdbId), eq(mediaCache.mediaType, mediaType)))
    .get();
  if (!row) return null;

  try {
    const parsed: unknown = JSON.parse(row.payload);
    return isShelfTitle(parsed) ? { title: parsed, fetchedAt: row.fetchedAt } : null;
  } catch {
    return null;
  }
}

/**
 * One season's cached episodes, or null.
 *
 * Seasons are series-only, so the key is `(tmdbId, "tv", seasonNumber)`; the
 * caller has already refused a film id and a season the title does not list.
 */
export function readSeason(tmdbId: number, seasonNumber: number): CachedSeason | null {
  const row = getDb()
    .select()
    .from(seasonCache)
    .where(
      and(
        eq(seasonCache.tmdbId, tmdbId),
        eq(seasonCache.mediaType, "tv"),
        eq(seasonCache.seasonNumber, seasonNumber),
      ),
    )
    .get();
  if (!row) return null;

  try {
    const parsed: unknown = JSON.parse(row.payload);
    return isSeasonDetail(parsed) ? { season: parsed, fetchedAt: row.fetchedAt } : null;
  } catch {
    return null;
  }
}

/**
 * Replaces one season row after a **successful** fetch.
 *
 * A throw or a non-200 must never reach this function: an empty episode list
 * is a confirmed answer and clears the old one, while a failed request writes
 * nothing and leaves the cached season serving. That split is the whole point
 * of a separate row.
 */
export function writeSeason(tmdbId: number, season: SeasonDetail, fetchedAt: Date): void {
  getDb()
    .insert(seasonCache)
    .values({
      tmdbId,
      mediaType: "tv",
      seasonNumber: season.seasonNumber,
      payload: JSON.stringify(season),
      fetchedAt,
    })
    .onConflictDoUpdate({
      target: [seasonCache.tmdbId, seasonCache.mediaType, seasonCache.seasonNumber],
      set: { payload: JSON.stringify(season), fetchedAt },
    })
    .run();
}

/**
 * A detail payload is an enrichment, never a replacement.
 *
 * A list knows the card fields and nothing else; a detail response knows all of
 * them but may omit one (`runtime` on an unreleased film). Spreading the second
 * over the first would let an omitted field delete a known one, so absent means
 * "keep what we had" and the identity fields always come from the caller.
 */
export function mergeTitlePayload(
  base: ShelfTitle | null,
  incoming: Partial<ShelfTitle>,
  identity: ShelfKey,
): ShelfTitle {
  const defined = Object.fromEntries(
    Object.entries(incoming).filter(([, value]) => value !== undefined),
  ) as Partial<ShelfTitle>;

  return {
    tmdbId: identity.tmdbId,
    mediaType: identity.mediaType,
    title: defined.title ?? base?.title ?? "",
    overview: defined.overview ?? base?.overview ?? "",
    posterPath: defined.posterPath ?? base?.posterPath ?? null,
    backdropPath: defined.backdropPath ?? base?.backdropPath ?? null,
    year: defined.year ?? base?.year ?? null,
    voteAverage: defined.voteAverage ?? base?.voteAverage ?? null,
    ...(base?.tagline !== undefined || defined.tagline !== undefined
      ? { tagline: defined.tagline ?? base?.tagline }
      : {}),
    ...(base?.runtimeMinutes !== undefined || defined.runtimeMinutes !== undefined
      ? { runtimeMinutes: defined.runtimeMinutes ?? base?.runtimeMinutes }
      : {}),
    ...(base?.seasonCount !== undefined || defined.seasonCount !== undefined
      ? { seasonCount: defined.seasonCount ?? base?.seasonCount }
      : {}),
    ...(base?.episodeCount !== undefined || defined.episodeCount !== undefined
      ? { episodeCount: defined.episodeCount ?? base?.episodeCount }
      : {}),
    ...(base?.status !== undefined || defined.status !== undefined
      ? { status: defined.status ?? base?.status }
      : {}),
    ...(base?.genres !== undefined || defined.genres !== undefined
      ? { genres: defined.genres ?? base?.genres }
      : {}),
    ...(base?.genreIds !== undefined || defined.genreIds !== undefined
      ? { genreIds: defined.genreIds ?? base?.genreIds }
      : {}),
    ...(base?.cast !== undefined || defined.cast !== undefined
      ? { cast: defined.cast ?? base?.cast }
      : {}),
    ...(base?.director !== undefined || defined.director !== undefined
      ? { director: defined.director ?? base?.director }
      : {}),
    ...(base?.creators !== undefined || defined.creators !== undefined
      ? { creators: defined.creators ?? base?.creators }
      : {}),
    ...(base?.seasons !== undefined || defined.seasons !== undefined
      ? { seasons: defined.seasons ?? base?.seasons }
      : {}),
    ...(base?.trailers !== undefined || defined.trailers !== undefined
      ? { trailers: defined.trailers ?? base?.trailers }
      : {}),
    // Deliberately not part of `hasDetailPayload`: a payload cached before this
    // field existed stays fresh, so no title refetches just to gain it.
    ...(base?.externalIds !== undefined || defined.externalIds !== undefined
      ? { externalIds: defined.externalIds ?? base?.externalIds }
      : {}),
  };
}

/** The db handle, or the transaction handle inside one: both accept `insert`. */
type SqliteWriter = BaseSQLiteDatabase<"sync", RunResult, typeof schema>;

function upsertTitle(tx: SqliteWriter, title: ShelfTitle, fetchedAt: Date): void {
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

function hasDetailFields(title: ShelfTitle): boolean {
  return (
    title.tagline !== undefined ||
    title.runtimeMinutes !== undefined ||
    title.seasonCount !== undefined ||
    title.episodeCount !== undefined ||
    title.seasons !== undefined ||
    title.status !== undefined ||
    title.genres !== undefined ||
    title.cast !== undefined ||
    title.director !== undefined ||
    title.creators !== undefined ||
    title.trailers !== undefined ||
    title.externalIds !== undefined
  );
}

/** Writes the list and its titles together, so a crash cannot leave half a wall. */
export function writeRowSnapshot(rowId: RowId, titles: readonly ShelfTitle[], fetchedAt: Date): void {
  const db = getDb();
  db.transaction((tx) => {
    const existingByKey = new Map<string, { title: ShelfTitle; fetchedAt: Date }>();
    if (titles.length > 0) {
      const ids = [...new Set(titles.map((title) => title.tmdbId))];
      const existingRows = tx.select().from(mediaCache).where(inArray(mediaCache.tmdbId, ids)).all();
      for (const row of existingRows) {
        try {
          const parsed: unknown = JSON.parse(row.payload);
          if (isShelfTitle(parsed)) {
            existingByKey.set(`${row.mediaType}:${row.tmdbId}`, {
              title: parsed,
              fetchedAt: row.fetchedAt,
            });
          }
        } catch {
          // Ignore malformed cached rows.
        }
      }
    }

    for (const title of titles) {
      const existing = existingByKey.get(`${title.mediaType}:${title.tmdbId}`);
      if (existing) {
        const incomingHasDetail = hasDetailFields(title);
        const existingHasDetail = hasDetailFields(existing.title);
        // Preserve existing detail-only fields (and aligned detail genreIds) when
        // a list-only payload lands over a cached detail row.
        const incomingForMerge: Partial<ShelfTitle> =
          existing.title.genres !== undefined && title.genres === undefined
            ? { ...title, genreIds: undefined }
            : title;
        const merged = mergeTitlePayload(existing.title, incomingForMerge, {
          tmdbId: title.tmdbId,
          mediaType: title.mediaType,
        });
        const nextFetchedAt =
          existingHasDetail && !incomingHasDetail ? existing.fetchedAt : fetchedAt;
        upsertTitle(tx, merged, nextFetchedAt);
      } else {
        upsertTitle(tx, title, fetchedAt);
      }
    }

    const items = JSON.stringify(titles.map(({ tmdbId, mediaType }) => ({ tmdbId, mediaType })));
    tx.insert(shelf)
      .values({ id: rowId, items, fetchedAt })
      .onConflictDoUpdate({ target: shelf.id, set: { items, fetchedAt } })
      .run();
  });
}

/** One title, after a detail visit. The list snapshot is untouched on purpose. */
export function writeTitle(title: ShelfTitle, fetchedAt: Date): void {
  upsertTitle(getDb(), title, fetchedAt);
}

/**
 * Drops every list snapshot so the next render refetches. The per-title rows
 * stay: they are a cache, and a refetch simply refreshes the ones it needs.
 *
 * Every row, not just the shelf's: this is called when the credential changes,
 * and a list fetched with the old key is as suspect as the shelf was. The row
 * ids stay inside the module that owns them — a caller should not know one.
 */
export function clearRowSnapshots(): void {
  getDb().delete(shelf).run();
}