import { readTmdbCredential } from "@/server/settings";
import { readCachedTitles, readShelfSnapshot, SHELF_TTL_MS, writeShelfSnapshot } from "./cache";
import { fetchTrending, TmdbRequestError } from "./tmdb";
import type { ShelfResult } from "./types";

export { fetchTrending, TmdbRequestError } from "./tmdb";
export type { MediaType, ShelfResult, ShelfState, ShelfTitle, TmdbCredential } from "./types";

/**
 * The shelf, from cache when it is fresh, from TMDB when it is not.
 *
 * The order of preference is deliberate: a good cache beats a network call, and
 * a stale cache beats an error screen. `force` is the "try again" path, which
 * bypasses freshness but still falls back to the saved wall if the fetch fails.
 */
export async function getShelf({ force = false }: { force?: boolean } = {}): Promise<ShelfResult> {
  const snapshot = readShelfSnapshot();
  const cached = snapshot ? readCachedTitles(snapshot.items) : [];
  const complete = snapshot !== null && cached.length === snapshot.items.length && cached.length > 0;
  const fresh = complete && Date.now() - snapshot.fetchedAt.getTime() < SHELF_TTL_MS;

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
    const titles = await fetchTrending(credential);
    if (titles.length === 0) throw new Error("TMDB returned no usable titles");

    const fetchedAt = new Date();
    writeShelfSnapshot(titles, fetchedAt);
    return { titles, fetchedAt, state: "fresh" };
  } catch (error) {
    // Never log the request URL: a v3 credential travels in its query string.
    const reason =
      error instanceof TmdbRequestError
        ? `status ${error.status}`
        : error instanceof Error
          ? error.name
          : "unknown error";
    process.stderr.write(
      `[requester] TMDB fetch failed (${reason}); ${cached.length > 0 ? "showing the last saved shelf" : "the shelf is empty"}.\n`,
    );

    return cached.length > 0
      ? { titles: cached, fetchedAt: snapshot?.fetchedAt ?? null, state: "stale" }
      : { titles: [], fetchedAt: snapshot?.fetchedAt ?? null, state: "error" };
  }
}