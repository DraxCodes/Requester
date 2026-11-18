import { readTmdbCredential } from "@/server/settings";
import {
  mergeTitlePayload,
  readCachedTitles,
  readRowSnapshot,
  readTitle,
  SHELF_TTL_MS,
  writeRowSnapshot,
  writeTitle,
} from "./cache";
import { fetchRow, fetchSearch, fetchTitleDetail, ROW_SPECS, TmdbRequestError } from "./tmdb";
import type {
  BrowseRow,
  DetailResult,
  MediaType,
  RowId,
  SearchResult,
  ShelfResult,
  ShelfTitle,
} from "./types";

export { clearRowSnapshots } from "./cache";
export { fetchRow, fetchSearch, fetchTitleDetail, fetchTrending, ROW_SPECS, TmdbRequestError } from "./tmdb";
export type {
  BrowseRow,
  CastMember,
  DetailResult,
  DetailState,
  MediaType,
  RowId,
  SearchResult,
  ShelfResult,
  ShelfState,
  ShelfTitle,
  TmdbCredential,
} from "./types";

/**
 * The metadata seam: four functions, and everything below them.
 *
 * Inside: the credential choice, URL building, the timeout, the fixed origin,
 * per-row TTL, stale-on-error, payload validation and the detail merge. No
 * caller builds a TMDB URL, sees a credential, or knows a cache row id. That is
 * the depth the shelf already had, and it is the property a browse page must
 * not delete by assembling its own fetch.
 */

function describeFailure(error: unknown): string {
  // Never log the request URL: a v3 credential travels in its query string.
  return error instanceof TmdbRequestError
    ? `status ${error.status}`
    : error instanceof Error
      ? error.name
      : "unknown error";
}

/**
 * One list, from cache when it is fresh, from TMDB when it is not.
 *
 * The order of preference is deliberate: a good cache beats a network call, and
 * a stale cache beats an error screen. `force` is the "try again" path, which
 * bypasses freshness but still falls back to the saved list if the fetch fails.
 */
export async function getRow(rowId: RowId, { force = false }: { force?: boolean } = {}): Promise<ShelfResult> {
  const snapshot = readRowSnapshot(rowId);
  const cached = snapshot ? readCachedTitles(snapshot.items) : [];
  const complete = snapshot !== null && cached.length === snapshot.items.length && cached.length > 0;
  const fresh =
    snapshot !== null && complete && Date.now() - snapshot.fetchedAt.getTime() < SHELF_TTL_MS;

  if (fresh && !force) {
    return { titles: cached, fetchedAt: snapshot.fetchedAt, state: "fresh" };
  }

  const credential = readTmdbCredential();
  if (!credential) {
    return cached.length > 0
      ? { titles: cached, fetchedAt: snapshot?.fetchedAt ?? null, state: "stale" }
      : { titles: [], fetchedAt: snapshot?.fetchedAt ?? null, state: "unconfigured" };
  }

  try {
    const titles = await fetchRow(credential, rowId);
    if (titles.length === 0) throw new Error("TMDB returned no usable titles");

    const fetchedAt = new Date();
    writeRowSnapshot(rowId, titles, fetchedAt);
    return { titles, fetchedAt, state: "fresh" };
  } catch (error) {
    process.stderr.write(
      `[requester] TMDB fetch failed (${rowId}, ${describeFailure(error)}); ${
        cached.length > 0 ? "showing the last saved list" : "the list is empty"
      }.\n`,
    );

    return cached.length > 0
      ? { titles: cached, fetchedAt: snapshot?.fetchedAt ?? null, state: "stale" }
      : { titles: [], fetchedAt: snapshot?.fetchedAt ?? null, state: "error" };
  }
}

/** The home shelf: one row, with the name the foundation gave it. */
export function getShelf({ force = false }: { force?: boolean } = {}): Promise<ShelfResult> {
  return getRow("trending-week", { force });
}

/**
 * Every row `/browse` shows, fetched together.
 *
 * Each row is resolved independently, so one dead endpoint costs one row rather
 * than the page: a cold render makes up to three calls, and a stale row still
 * renders while its neighbours are fresh.
 */
export async function getBrowseRows({ force = false }: { force?: boolean } = {}): Promise<BrowseRow[]> {
  return Promise.all(
    ROW_SPECS.map(async (spec) => {
      const result = await getRow(spec.id, { force });
      return { id: spec.id, label: spec.label, titles: result.titles, state: result.state };
    }),
  );
}

/**
 * Catalogue search.
 *
 * Empty query short-circuits before the credential read: nothing was asked, so
 * there is nothing to be unconfigured about. Results are **not** cached — the
 * query space is unbounded and a table keyed by it is one nobody tunes (lane 1
 * spec, D4). The per-title rows stay in `media_cache` because a detail visit
 * writes them, not because search does.
 */
export async function searchTitles({
  query,
  page = 1,
}: {
  query: string;
  page?: number;
}): Promise<SearchResult> {
  const trimmed = query.trim();
  if (!trimmed) {
    return { query: "", page: 1, totalPages: 0, titles: [], state: "idle" };
  }

  const credential = readTmdbCredential();
  if (!credential) {
    return { query: trimmed, page: 1, totalPages: 0, titles: [], state: "unconfigured" };
  }

  try {
    const result = await fetchSearch(credential, { query: trimmed, page });
    return {
      query: trimmed,
      page: result.page,
      totalPages: result.totalPages,
      titles: result.titles,
      state: "fresh",
    };
  } catch (error) {
    process.stderr.write(`[requester] TMDB search failed (${describeFailure(error)}).\n`);
    return { query: trimmed, page: 1, totalPages: 0, titles: [], state: "error" };
  }
}

/**
 * One cached title, card fields only, or null.
 *
 * Lane 2's list resolves a row's title and poster from here rather than reading
 * `media_cache` itself: the payload shape belongs to this seam, and a second
 * reader of that JSON would be a second place to break it.
 */
export function readCachedTitle(mediaType: MediaType, tmdbId: number): ShelfTitle | null {
  return readTitle(mediaType, tmdbId)?.title ?? null;
}

function hasDetailPayload(title: ShelfTitle): boolean {
  return (
    title.genres !== undefined ||
    title.cast !== undefined ||
    title.runtimeMinutes !== undefined ||
    title.seasonCount !== undefined
  );
}

/**
 * One title, enriched.
 *
 * A cached card payload is not enough for a detail page, so freshness is
 * "cached **and** enriched". The merge keeps a list's card fields and a detail
 * response cannot delete one by omitting it. A 404 with nothing cached is the
 * only "not found" — a 404 with a payload shows the payload, because the user
 * has something to read either way.
 */
export async function getTitleDetail({
  mediaType,
  tmdbId,
}: {
  mediaType: MediaType;
  tmdbId: number;
}): Promise<DetailResult> {
  const cached = readTitle(mediaType, tmdbId);
  const fresh = cached !== null && hasDetailPayload(cached.title) && Date.now() - cached.fetchedAt.getTime() < SHELF_TTL_MS;

  if (fresh) return { title: cached.title, state: "fresh" };

  const credential = readTmdbCredential();
  if (!credential) {
    return cached ? { title: cached.title, state: "stale" } : { title: null, state: "unconfigured" };
  }

  try {
    const incoming = await fetchTitleDetail(credential, { mediaType, tmdbId });
    const merged = mergeTitlePayload(cached?.title ?? null, incoming, { tmdbId, mediaType });
    if (!merged.title) throw new Error("TMDB returned no usable title");

    writeTitle(merged, new Date());
    return { title: merged, state: "fresh" };
  } catch (error) {
    process.stderr.write(
      `[requester] TMDB title fetch failed (${mediaType}/${tmdbId}, ${describeFailure(error)}); ${
        cached ? "showing what we had" : "nothing to show"
      }.\n`,
    );

    if (cached) return { title: cached.title, state: "stale" };
    const notFound = error instanceof TmdbRequestError && error.status === 404;
    return { title: null, state: notFound ? "notfound" : "error" };
  }
}