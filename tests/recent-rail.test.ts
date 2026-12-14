import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/server/db";
import { libraryItem, mediaCache, mediaServer } from "@/server/db/schema";
import {
  hydrateRecentAdditions,
  listMediaServers,
  recentAdditionsForShelf,
  saveMediaServer,
} from "@/server/library";
import { replaceLibrarySnapshot } from "@/server/library/store";

/**
 * The "Just added" rail, with no sockets.
 *
 * Two halves worth separating: the read (which of the household's own titles,
 * in what order, cut to what) and the fill (the six posters a cold cache is
 * allowed to fetch after the response). Neither needs Plex or TMDB to answer.
 */

const NOW = Date.UTC(2026, 11, 14, 12, 0, 0);
const DAY = 86_400_000;

function server(kind: "plex" | "jellyfin", secret = `${kind}-token`) {
  const result = saveMediaServer({
    kind,
    label: kind === "plex" ? "Plex" : "Jellyfin",
    baseUrl: `http://${kind}.test:32400`,
    secret,
  });
  if (!result.ok) throw new Error(result.error);
  const row = listMediaServers().find((entry) => entry.kind === kind);
  if (!row) throw new Error("server row missing after save");
  return row;
}

function title(
  mediaType: "movie" | "tv",
  tmdbId: number,
  extra: { title?: string; year?: number; addedAt?: Date | null } = {},
) {
  return {
    sourceItemId: String(tmdbId),
    mediaType,
    tmdbId,
    title: extra.title ?? `Title ${tmdbId}`,
    year: extra.year ?? 2000,
    episodeCount: null,
    genres: [],
    addedAt: extra.addedAt ?? null,
  };
}

/** One metadata cache row, in the shape the detail lane writes. */
function cache(mediaType: "movie" | "tv", tmdbId: number, posterPath: string) {
  getDb()
    .insert(mediaCache)
    .values({
      tmdbId,
      mediaType,
      payload: JSON.stringify({
        tmdbId,
        mediaType,
        title: `Cached ${tmdbId}`,
        overview: "A cached payload.",
        posterPath,
        backdropPath: null,
        year: 1999,
        voteAverage: 7.5,
      }),
      fetchedAt: new Date(NOW),
    })
    .run();
}

beforeEach(() => {
  // Explicit, in dependency order: the cascade is the app's schema, not a
  // guarantee this connection has switched it on.
  getDb().delete(libraryItem).run();
  getDb().delete(mediaServer).run();
  getDb().delete(mediaCache).run();
  expect(getDb().select().from(libraryItem).all()).toHaveLength(0);
});

describe("recentAdditionsForShelf", () => {
  it("has nothing to say when no media server is saved", () => {
    // Not an empty rail with a failure sentence — no rail at all. The shelf
    // already carries one "connect something" panel.
    expect(recentAdditionsForShelf()).toEqual({ configured: false, titles: [], missing: [] });
  });

  it("draws the newest first, one row per title across two servers", () => {
    const plex = server("plex");
    const jellyfin = server("jellyfin");
    replaceLibrarySnapshot(
      plex.id,
      [
        title("movie", 1, { title: "Oldest", addedAt: new Date(NOW - 5 * DAY) }),
        title("movie", 2, { title: "Newest", addedAt: new Date(NOW - 1 * DAY) }),
        // Plex never reported an added date for this one: it is in the library,
        // it is not "just added", and a zero-date stand-in is not an answer.
        title("movie", 3, { title: "Undated" }),
      ],
      NOW,
    );
    // The same film on a second server is one title on the rail, and the
    // later arrival wins because that is the row the household sees first.
    replaceLibrarySnapshot(
      jellyfin.id,
      [title("movie", 2, { title: "Newest (Jellyfin)", addedAt: new Date(NOW - 2 * DAY) })],
      NOW,
    );

    const shelf = recentAdditionsForShelf();

    expect(shelf.configured).toBe(true);
    expect(shelf.titles.map((entry) => entry.tmdbId)).toEqual([2, 1]);
  });

  it("narrows the read to the filter's media type", () => {
    const plex = server("plex");
    replaceLibrarySnapshot(
      plex.id,
      [
        title("movie", 10, { addedAt: new Date(NOW - DAY) }),
        title("tv", 11, { addedAt: new Date(NOW - 2 * DAY) }),
      ],
      NOW,
    );

    expect(recentAdditionsForShelf({ mediaType: "tv" }).titles.map((t) => t.tmdbId)).toEqual([11]);
    // One film and one series: the filter picks the series, so nothing is left
    // to look at when the same rail is asked for films' opposite.
    expect(recentAdditionsForShelf({ mediaType: "tv" }).titles).toHaveLength(1);
  });

  it("fills the card from the cache when the cache has the title", () => {
    const plex = server("plex");
    replaceLibrarySnapshot(plex.id, [title("movie", 20, { addedAt: new Date(NOW) })], NOW);
    cache("movie", 20, "/cached-poster.jpg");

    const [entry] = recentAdditionsForShelf().titles;
    if (!entry) throw new Error("the rail dropped a cached title");

    expect(entry.posterPath).toBe("/cached-poster.jpg");
    expect(entry.title).toBe("Cached 20");
    expect(recentAdditionsForShelf().missing).toEqual([]);
  });

  it("draws a title the cache has never seen, and queues it for the next visit", () => {
    const plex = server("plex");
    replaceLibrarySnapshot(
      plex.id,
      [title("tv", 21, { title: "Uncached Show", year: 2011, addedAt: new Date(NOW) })],
      NOW,
    );

    const shelf = recentAdditionsForShelf();

    // The title and the year are the server's; the poster is the card's own
    // placeholder until the fill runs. A missing poster is not a missing title.
    expect(shelf.titles[0]).toMatchObject({
      tmdbId: 21,
      title: "Uncached Show",
      year: 2011,
      posterPath: null,
    });
    expect(shelf.missing).toEqual([{ mediaType: "tv", tmdbId: 21 }]);
  });
});

describe("hydrateRecentAdditions", () => {
  it("stops at the first refusal when no TMDB key is saved", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const filled = await hydrateRecentAdditions([
      { mediaType: "movie", tmdbId: 30 },
      { mediaType: "movie", tmdbId: 31 },
    ]);

    // Twelve chances to be told the same "no key" is not a retry, it is a loop.
    expect(filled).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
  });

  it("counts only what it asked for, never the whole list", async () => {
    const keys = Array.from({ length: 20 }, (_, index) => ({
      mediaType: "movie" as const,
      tmdbId: 100 + index,
    }));
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const filled = await hydrateRecentAdditions(keys, { limit: 0 });

    expect(filled).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
  });
});
