import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/server/db";
import { integration, libraryEpisode, libraryItem, mediaCache, mediaServer, request } from "@/server/db/schema";
import { saveIntegration } from "@/server/settings";
import { saveStoredDefaults } from "@/server/arr";
import { SYNC_TTL_MS, saveMediaServer, listMediaServers } from "@/server/library";
import { replaceLibrarySnapshot } from "@/server/library/store";
import { createRequest, getRequestState, reconcileInFlight, refreshRequest, resetSnapshots } from "@/server/requests";
import { STATUS_TTL_MS } from "@/server/arr";
import { saveApprovalSettings } from "@/server/capacity/approval";

/**
 * The request path when the house already owns the title.
 *
 * The distinction this pins: Plex ownership is `ready`, not `requested`. It
 * writes no `request` row and posts nothing to arr, and it works even when arr
 * was never configured — because the film is already watchable.
 */

const ARR_KEY = "radarr-key-1234567890abcd";
const MOVIE_DRAFT = {
  id: 0,
  tmdbId: 603,
  title: "The Matrix",
  year: 1999,
  titleSlug: "the-matrix-603",
  images: [],
  genres: [],
};

type Reply = { status: number; body: unknown };
type Handler = (url: URL, init: RequestInit) => Reply;
type Routes = Record<string, Handler>;

function stub(routes: Routes) {
  const calls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : String(input));
    const method = init.method ?? "GET";
    calls.push(`${method} ${url.pathname}${url.search}`);
    const handler = routes[`${method} ${url.pathname}`];
    if (!handler) return new Response(JSON.stringify({ message: "not found" }), { status: 404 });
    const reply = handler(url, init);
    return new Response(JSON.stringify(reply.body), {
      status: reply.status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function configureRadarr() {
  saveIntegration({ type: "radarr", label: "Radarr", baseUrl: "http://radarr.test:7878", secret: ARR_KEY });
  saveStoredDefaults("radarr", { qualityProfileId: 7, rootFolder: "/storage/Movies" });
}

function own(mediaType: "movie" | "tv", tmdbId: number, seenAt = Date.now()) {
  saveMediaServer({
    kind: "plex",
    label: "Plex",
    baseUrl: "http://plex.test:32400",
    secret: "plex-token-1234",
  });
  const plex = listMediaServers()[0]!;
  replaceLibrarySnapshot(
    plex.id,
    [
      {
        sourceItemId: String(tmdbId),
        mediaType,
        tmdbId,
        title: "Owned",
        year: 1999,
        episodeCount: mediaType === "tv" ? 73 : null,
      },
    ],
    seenAt,
  );
  return plex;
}

function cacheTitle(tmdbId: number, mediaType: "movie" | "tv", title: string) {
  getDb()
    .insert(mediaCache)
    .values({
      tmdbId,
      mediaType,
      payload: JSON.stringify({ tmdbId, mediaType, title, posterPath: "/poster.jpg", year: 1999 }),
      fetchedAt: new Date(),
    })
    .run();
}

beforeEach(() => {
  const db = getDb();
  db.delete(request).run();
  db.delete(libraryEpisode).run();
  db.delete(libraryItem).run();
  db.delete(mediaServer).run();
  db.delete(integration).run();
  db.delete(mediaCache).run();
  resetSnapshots();
});

describe("a title Plex already has", () => {
  it("reads Ready to watch with On Plex, and needs no arr at all", async () => {
    own("movie", 603);

    const state = getRequestState("movie", 603);
    expect(state).toMatchObject({
      status: "ready",
      blocked: null,
      stale: false,
      sources: ["plex"],
    });

    const { fetchImpl, calls } = stub({});
    const asked = await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl });

    expect(asked).toMatchObject({ status: "ready", blocked: null, sources: ["plex"] });
    expect(calls).toHaveLength(0);
    expect(getDb().select().from(request).all()).toHaveLength(0);
  });

  it("never posts to Radarr even when Radarr is configured and would accept it", async () => {
    configureRadarr();
    own("movie", 603);

    const { fetchImpl, calls } = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [] }),
      "GET /api/v3/movie/lookup": () => ({ status: 200, body: [MOVIE_DRAFT] }),
      "POST /api/v3/movie": () => ({ status: 201, body: { ...MOVIE_DRAFT, id: 1 } }),
    });

    const state = await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl });

    expect(state.status).toBe("ready");
    expect(calls.some((call) => call.startsWith("POST"))).toBe(false);
    expect(calls.some((call) => call.includes("/api/v3/movie"))).toBe(false);
  });

  it("answers a refresh from SQLite without asking arr", async () => {
    own("tv", 1399);

    const { fetchImpl, calls } = stub({});
    const state = await refreshRequest(
      { mediaType: "tv", tmdbId: 1399 },
      { fetchImpl, now: () => Date.now() + SYNC_TTL_MS + 1 },
    );

    expect(state).toMatchObject({ status: "ready", sources: ["plex"] });
    expect(calls).toHaveLength(0);
  });

  it("still reads Ready to watch when the snapshot is stale", async () => {
    const plex = own("movie", 603);
    // Stale, but no socket is allowed to answer a page render.
    getDb()
      .update(mediaServer)
      .set({ lastSyncedAt: new Date(Date.now() - SYNC_TTL_MS - 60_000) })
      .where(eq(mediaServer.id, plex.id))
      .run();

    const { fetchImpl, calls } = stub({});
    const state = getRequestState("movie", 603);

    expect(state).toMatchObject({ status: "ready", sources: ["plex"] });
    expect(calls).toHaveLength(0);
    void fetchImpl;
  });
});

describe("a title Plex does not have", () => {
  it("keeps the existing arr path", async () => {
    configureRadarr();
    cacheTitle(999, "movie", "Not Owned");
    let posted: Record<string, unknown> | null = null;

    const { fetchImpl, calls } = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [] }),
      "GET /api/v3/movie/lookup": () => ({ status: 200, body: [{ ...MOVIE_DRAFT, tmdbId: 999 }] }),
      "POST /api/v3/movie": (_url, init) => {
        posted = JSON.parse(String(init.body));
        return { status: 201, body: { ...MOVIE_DRAFT, tmdbId: 999, id: 42 } };
      },
      "GET /api/v3/movie/42": () => ({ status: 200, body: { id: 42, hasFile: false } }),
      "GET /api/v3/queue": () => ({ status: 200, body: { totalRecords: 0 } }),
    });

    const state = await createRequest({ mediaType: "movie", tmdbId: 999 }, null, { fetchImpl });

    expect(state.status).toBe("requested");
    expect(state.sources).toEqual([]);
    expect(posted).not.toBeNull();
    expect(getDb().select().from(request).all()).toHaveLength(1);
    expect(calls.some((call) => call.startsWith("POST"))).toBe(true);
  });

  it("falls through to arr when the Plex sync itself fails", async () => {
    configureRadarr();
    cacheTitle(604, "movie", "Plex Is Down");
    const plex = own("movie", 603);
    // Old snapshot: the next request tries to refresh it.
    getDb()
      .update(mediaServer)
      .set({ lastSyncedAt: new Date(Date.now() - SYNC_TTL_MS - 60_000) })
      .where(eq(mediaServer.id, plex.id))
      .run();

    const { fetchImpl, calls } = stub({
      // Plex is not in the route table, so its request gets a 404 and the sync
      // records `notfound`; the previous row survives and arr still answers.
      "GET /api/v3/movie": () => ({ status: 200, body: [] }),
      "GET /api/v3/movie/lookup": () => ({ status: 200, body: [{ ...MOVIE_DRAFT, tmdbId: 604 }] }),
      "POST /api/v3/movie": () => ({
        status: 201,
        body: { ...MOVIE_DRAFT, tmdbId: 604, id: 43 },
      }),
      "GET /api/v3/movie/43": () => ({ status: 200, body: { id: 43, hasFile: false } }),
      "GET /api/v3/queue": () => ({ status: 200, body: { totalRecords: 0 } }),
    });

    const state = await createRequest({ mediaType: "movie", tmdbId: 604 }, null, { fetchImpl });

    expect(state.status).toBe("requested");
    expect(calls.some((call) => call.startsWith("POST"))).toBe(true);
    // The failed sync kept the only title the index had.
    expect(listMediaServers()[0]?.itemCount).toBe(1);
    expect(listMediaServers()[0]?.lastSyncError).toBe("notfound");
  });

  it("allows requesting Season 2 when Plex episode index only holds Season 1", async () => {
    saveApprovalSettings({ capGb: 0, percentOfFree: 0, autoMovie: true, autoTv: true });
    saveIntegration({ type: "sonarr", label: "Sonarr", baseUrl: "http://sonarr.test:8989", secret: "sonarr-key-1234567890abcd" });
    saveStoredDefaults("sonarr", { qualityProfileId: 4, rootFolder: "/storage/TvShows" });

    saveMediaServer({
      kind: "plex",
      label: "Plex",
      baseUrl: "http://plex.test:32400",
      secret: "plex-token-1234",
    });
    const plex = listMediaServers()[0]!;
    replaceLibrarySnapshot(
      plex.id,
      [{ sourceItemId: "10", mediaType: "tv", tmdbId: 83867, title: "Andor", year: 2022, episodeCount: 12 }],
      Date.now(),
      [{ showTmdbId: 83867, sourceItemId: "10-1-1", seasonNumber: 1, episodeNumber: 1 }],
    );

    const draft = {
      title: "Andor",
      tvdbId: 393189,
      tmdbId: 83867,
      seasons: [
        { seasonNumber: 1, monitored: true },
        { seasonNumber: 2, monitored: true },
      ],
    };
    const { fetchImpl, calls } = stub({
      "GET /api/v3/series": () => ({ status: 200, body: [] }),
      "GET /api/v3/series/lookup": () => ({ status: 200, body: [draft] }),
      "POST /api/v3/series": () => ({ status: 201, body: { ...draft, id: 77 } }),
    });

    const state = await createRequest(
      { mediaType: "tv", tmdbId: 83867, tvdbId: 393189, seasons: [2] },
      null,
      { fetchImpl },
    );

    expect(state.status).toBe("requested");
    expect(state.seasons).toEqual([2]);
    expect(calls.some((call) => call.startsWith("POST /api/v3/series"))).toBe(true);
    // Subsequent getRequestState for the Season 2 request does not falsely flip to ready.
    expect(getRequestState("tv", 83867).status).toBe("requested");
  });

  it("reconciles Plex-owned in-flight rows to ready even when Arr is unreachable", async () => {
    configureRadarr();
    const old = new Date(Date.now() - STATUS_TTL_MS - 5_000);
    getDb()
      .insert(request)
      .values({
        id: "r-plex-win",
        mediaType: "movie",
        tmdbId: 603,
        arrId: 44,
        status: "requested",
        statusCheckedAt: old,
        statusStale: false,
        lastError: null,
        requestedBy: null,
        origin: "asked",
        createdAt: old,
        updatedAt: old,
      })
      .run();

    own("movie", 603);
    const unreachable = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;

    const changed = await reconcileInFlight({ fetchImpl: unreachable });
    expect(changed).toBe(1);
    expect(getDb().select().from(request).get()?.status).toBe("ready");
  });
});