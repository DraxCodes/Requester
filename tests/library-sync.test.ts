import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { libraryItem, mediaServer } from "@/server/db/schema";
import {
  ensurePlexFresh,
  listMediaServers,
  saveMediaServer,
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
});