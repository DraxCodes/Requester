import type { MediaType, ShelfTitle } from "@/server/metadata";
import { getTitleDetail } from "@/server/metadata";
import { readCachedTitles, type ShelfKey } from "@/server/metadata/cache";
import { hasMediaServer, recentlyAdded } from "./store";

/**
 * The "Just added" rail, as one read.
 *
 * A recent addition is a row the media server already wrote: the vault records
 * Plex's own `addedAt` on every sweep, and `recentlyAdded` is the newest of
 * them. What that row does not carry is a poster — the metadata cache owns
 * those, and it only holds what someone has browsed.
 *
 * So the split is the shelf's usual one: the read is SQLite and always answers,
 * a title the cache has never seen is drawn from the row alone (the card's
 * initial-letter placeholder), and `hydrateRecentAdditions` fills the cache
 * afterwards, from `after()`, for the next visit. Nothing here waits on TMDB.
 */

/** Twelve fills the rail at 1440 and leaves the scroll short of endless. */
export const RECENT_RAIL_LIMIT = 12;

/**
 * Six a view: a cold cache fills in two visits, and every visit is bounded.
 * Raising this trades a page's latency budget for a warmer second visit.
 */
const HYDRATE_LIMIT = 6;

export type RecentShelf = {
  /** False when no media server is saved at all: the page draws no rail. */
  configured: boolean;
  titles: ShelfTitle[];
  /** Keys the server knows and TMDB has not cached yet, for the next visit. */
  missing: ShelfKey[];
};

/**
 * The newest titles the household owns, ready to draw.
 *
 * `mediaType` is the shelf's own filter, applied here rather than in the
 * component so a filtered rail cannot ask for more rows than it shows.
 */
export function recentAdditionsForShelf({
  limit = RECENT_RAIL_LIMIT,
  mediaType,
}: {
  limit?: number;
  mediaType?: MediaType;
} = {}): RecentShelf {
  if (!hasMediaServer()) {
    // No server, no rail: the shelf already carries the one "connect something"
    // panel, and a second would read as a failure where there is only a setup.
    return { configured: false, titles: [], missing: [] };
  }

  const rows = recentlyAdded(limit, { mediaType });
  const cached = new Map(
    readCachedTitles(rows.map((row) => ({ mediaType: row.mediaType, tmdbId: row.tmdbId }))).map(
      (title) => [`${title.mediaType}:${title.tmdbId}`, title],
    ),
  );

  const titles: ShelfTitle[] = [];
  const missing: ShelfKey[] = [];

  for (const row of rows) {
    const hit = cached.get(`${row.mediaType}:${row.tmdbId}`);
    if (hit) {
      titles.push(hit);
      continue;
    }

    missing.push({ mediaType: row.mediaType, tmdbId: row.tmdbId });
    // The card's own shape, filled from the only source that has these fields.
    // An empty `overview` and a null poster are honest: the title is real, the
    // catalogue's copy of it has not been fetched yet.
    titles.push({
      tmdbId: row.tmdbId,
      mediaType: row.mediaType,
      title: row.title,
      overview: "",
      posterPath: null,
      backdropPath: null,
      year: row.year,
      voteAverage: null,
    });
  }

  return { configured: true, titles, missing };
}

/**
 * Fetch the details a first visit could not draw, at most `limit` of them.
 *
 * Called from `after()`, so it never delays the response it was born from.
 * Without a TMDB key the first answer is `unconfigured` and the loop stops:
 * asking twelve times for a key nobody has entered is twelve identical
 * refusals, not twelve chances.
 *
 * Returns how many titles the cache can now draw, for the caller's log line.
 */
const hydratingKeys = new Set<string>();

export async function hydrateRecentAdditions(
  keys: readonly ShelfKey[],
  { limit = HYDRATE_LIMIT }: { limit?: number } = {},
): Promise<number> {
  let filled = 0;

  for (const key of keys.slice(0, limit)) {
    const dedupeKey = `${key.mediaType}:${key.tmdbId}`;
    if (hydratingKeys.has(dedupeKey)) continue;
    hydratingKeys.add(dedupeKey);
    try {
      const result = await getTitleDetail(key);
      if (result.state === "unconfigured") break;
      if (result.title) filled += 1;
    } finally {
      hydratingKeys.delete(dedupeKey);
    }
  }

  return filled;
}
