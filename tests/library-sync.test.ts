import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { libraryItem, mediaServer } from "@/server/db/schema";
import {
  ensurePlexFresh,
  listMediaServers,
  resetPlexFreshState,
  saveMediaServer,
  seasonAvailability,
  seasonOwnership,
  SYNC_TTL_MS,
  syncPlex,
} from "@/server/library";
import { replaceLibrarySnapshot } from "@/server/library/store";

/**
 * Sync is the only operation allowed to wait on Plex, and it is all-or-nothing:
 * a failed fetch leaves the previous snapshot in place. These tests pin both
 * halves, because an outage that empties the tags is worse than no tags.
 */

const BASE = "http://plex.test:32400";

function configurePlex() {
  const result = saveMediaServer({
    kind: "plex",
    label: "Plex",
    baseUrl: BASE,
    secret: "plex-token-1234",
  });
  if (!result.ok) throw new Error(result.error);
  return listMediaServers()[0]!;
}

function section() {
  return { MediaContainer: { size: 1, Directory: [{ key: "1", type: "movie", title: "Movies" }] } };
}

function oneMovie(tmdbId = 603) {
  return {
    MediaContainer: {
      size: 1,
      totalSize: 1,
      Metadata: [
        {
          ratingKey: String(tmdbId),
          type: "movie",
          title: "The Matrix",
          year: 1999,
          Guid: [{ id: `tmdb://${tmdbId}` }],
        },
      ],
    },
  };
}

function stub(handlers: Record<string, () => { status: number; body: unknown }>) {
  const calls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : String(input));
    calls.push(url.pathname);
    const handler = handlers[url.pathname];
    if (!handler) return new Response("{}", { status: 404 });
    const reply = handler();
    return new Response(JSON.stringify(reply.body), {
      status: reply.status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const unreachable = (async () => {
  throw new TypeError("fetch failed");
}) as typeof fetch;

beforeEach(() => {
  const db = getDb();
  db.delete(libraryItem).run();
  db.delete(mediaServer).run();
  resetPlexFreshState();
});

describe("a successful sync", () => {
  it("writes the snapshot and the successful stamp together", async () => {
    configurePlex();
    const { fetchImpl } = stub({
      "/library/sections": () => ({ status: 200, body: section() }),
      "/library/sections/1/all": () => ({ status: 200, body: oneMovie() }),
    });
    const now = Date.UTC(2026, 10, 28, 12, 0, 0);

    const result = await syncPlex({ fetchImpl, now: () => now });

    expect(result).toMatchObject({ ok: true, titles: 1 });
    const row = listMediaServers()[0];
    expect(row?.lastSyncedAt?.getTime()).toBe(now);
    expect(row?.lastSyncError).toBeNull();
    expect(row?.itemCount).toBe(1);
  });

  it("writes each show's episodes beside the title and reports the inventory", async () => {
    configurePlex();
    const at = Date.UTC(2026, 10, 28, 12, 0, 0);
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === "string" ? input : String(input));
      const reply = (body: unknown) =>
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        });

      if (url.pathname === "/library/sections") {
        return reply({
          MediaContainer: {
            size: 1,
            Directory: [{ key: "2", type: "show", title: "TV Shows" }],
          },
        });
      }
      if (url.pathname === "/library/sections/2/all") {
        if (url.searchParams.get("type") === "2") {
          return reply({
            MediaContainer: {
              size: 1,
              totalSize: 1,
              Metadata: [
                {
                  ratingKey: "10",
                  type: "show",
                  title: "One Piece",
                  year: 1999,
                  leafCount: 3,
                  Guid: [{ id: "tmdb://1399" }],
                },
              ],
            },
          });
        }
        return reply({
          MediaContainer: {
            size: 3,
            totalSize: 3,
            Metadata: [1, 2, 3].map((index) => ({
              ratingKey: `10-1-${index}`,
              type: "episode",
              grandparentRatingKey: "10",
              parentIndex: 1,
              index,
            })),
          },
        });
      }
      return new Response("{}", { status: 404 });
    }) as typeof fetch;

    const result = await syncPlex({ fetchImpl, now: () => at });

    expect(result).toMatchObject({ ok: true, titles: 1, episodes: 3 });
    expect(listMediaServers()[0]?.episodeCount).toBe(3);
    const season = seasonAvailability(1399, 1);
    expect(season.indexed).toBe(true);
    expect([...season.owned].sort()).toEqual([1, 2, 3]);
    expect(seasonOwnership(1399)?.get(1)).toBe(3);
  });

  it("claims no episode index when the episode sweep is empty", async () => {
    configurePlex();
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === "string" ? input : String(input));
      const body =
        url.pathname === "/library/sections"
          ? {
              MediaContainer: {
                size: 1,
                Directory: [{ key: "2", type: "show", title: "TV Shows" }],
              },
            }
          : url.searchParams.get("type") === "2"
            ? {
                MediaContainer: {
                  size: 1,
                  totalSize: 1,
                  Metadata: [
                    {
                      ratingKey: "10",
                      type: "show",
                      title: "One Piece",
                      year: 1999,
                      leafCount: 0,
                      Guid: [{ id: "tmdb://1399" }],
                    },
                  ],
                },
              }
            : { MediaContainer: { size: 0, totalSize: 0, Metadata: [] } };

      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    const result = await syncPlex({ fetchImpl });

    // An empty shell is not a title, so the sweep is empty; either way there is
    // no episode row and the page must make no claim.
    expect(result).toMatchObject({ ok: true, episodes: 0 });
    expect(seasonAvailability(1399, 1).indexed).toBe(false);
    expect(seasonOwnership(1399)).toBeNull();
  });
});

describe("a failed sync", () => {
  it("keeps every row and the old stamp, recording only the cause", async () => {
    const plex = configurePlex();
    const at = Date.UTC(2026, 10, 20, 12, 0, 0);
    replaceLibrarySnapshot(
      plex.id,
      [
        {
          sourceItemId: "603",
          mediaType: "movie",
          tmdbId: 603,
          title: "The Matrix",
          year: 1999,
          episodeCount: null,
        },
      ],
      at,
    );

    const result = await syncPlex({ fetchImpl: unreachable, now: () => at + 60_000 });

    expect(result).toEqual({ ok: false, failure: "unreachable" });
    const row = listMediaServers()[0];
    expect(row?.lastSyncedAt?.getTime()).toBe(at);
    expect(row?.lastSyncError).toBe("unreachable");
    expect(row?.itemCount).toBe(1);
  });

  it("records a refused token without deleting the library", async () => {
    const plex = configurePlex();
    replaceLibrarySnapshot(
      plex.id,
      [
        {
          sourceItemId: "1399",
          mediaType: "tv",
          tmdbId: 1399,
          title: "Game of Thrones",
          year: 2011,
          episodeCount: 73,
        },
      ],
      Date.UTC(2026, 10, 20),
    );

    const { fetchImpl } = stub({
      "/library/sections": () => ({ status: 401, body: {} }),
    });

    await syncPlex({ fetchImpl });

    expect(listMediaServers()[0]).toMatchObject({ itemCount: 1, lastSyncError: "refused" });
  });
});

describe("the freshness gate", () => {
  it("does not sync inside the TTL", async () => {
    configurePlex();
    const at = Date.UTC(2026, 10, 28, 12, 0, 0);
    const { fetchImpl } = stub({
      "/library/sections": () => ({ status: 200, body: section() }),
      "/library/sections/1/all": () => ({ status: 200, body: oneMovie() }),
    });
    await syncPlex({ fetchImpl, now: () => at });

    const later = stub({});
    await ensurePlexFresh({ fetchImpl: later.fetchImpl, now: () => at + 1_000 });

    expect(later.calls).toHaveLength(0);
  });

  it("syncs once the TTL has passed", async () => {
    configurePlex();
    const at = Date.UTC(2026, 10, 28, 12, 0, 0);
    const first = stub({
      "/library/sections": () => ({ status: 200, body: section() }),
      "/library/sections/1/all": () => ({ status: 200, body: oneMovie() }),
    });
    await syncPlex({ fetchImpl: first.fetchImpl, now: () => at });

    const later = stub({
      "/library/sections": () => ({ status: 401, body: {} }),
    });
    await ensurePlexFresh({ fetchImpl: later.fetchImpl, now: () => at + SYNC_TTL_MS + 1 });

    expect(later.calls).toEqual(["/library/sections"]);
  });

  it("does nothing when Plex is not configured", async () => {
    const { fetchImpl, calls } = stub({});
    await ensurePlexFresh({ fetchImpl });
    expect(calls).toHaveLength(0);
  });

  it("backs off during the failure cooldown and deduplicates concurrent refreshes", async () => {
    configurePlex();
    const at = Date.UTC(2026, 10, 28, 12, 0, 0);
    const first = stub({
      "/library/sections": () => ({ status: 200, body: section() }),
      "/library/sections/1/all": () => ({ status: 200, body: oneMovie() }),
    });
    await syncPlex({ fetchImpl: first.fetchImpl, now: () => at });

    const failing = stub({
      "/library/sections": () => ({ status: 503, body: {} }),
    });
    const afterTtl = at + SYNC_TTL_MS + 1;
    await Promise.all([
      ensurePlexFresh({ fetchImpl: failing.fetchImpl, now: () => afterTtl }),
      ensurePlexFresh({ fetchImpl: failing.fetchImpl, now: () => afterTtl }),
    ]);
    // Both concurrent callers shared one sync attempt.
    expect(failing.calls).toEqual(["/library/sections"]);

    // Subsequent call within failure cooldown makes no socket call.
    const second = stub({});
    await ensurePlexFresh({ fetchImpl: second.fetchImpl, now: () => afterTtl + 10_000 });
    expect(second.calls).toHaveLength(0);
  });

  it("refuses an HTTP 200 HTML page without wiping the existing snapshot", async () => {
    const plex = configurePlex();
    const at = Date.UTC(2026, 10, 28, 12, 0, 0);
    replaceLibrarySnapshot(
      plex.id,
      [{ sourceItemId: "603", mediaType: "movie", tmdbId: 603, title: "The Matrix", year: 1999, episodeCount: null }],
      at,
    );

    const htmlFetch = (async () =>
      new Response("<!DOCTYPE html><html>Login</html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      })) as typeof fetch;

    const result = await syncPlex({ fetchImpl: htmlFetch, now: () => at + 60_000 });
    expect(result).toEqual({ ok: false, failure: "rejected" });
    expect(listMediaServers()[0]?.itemCount).toBe(1);
  });
});