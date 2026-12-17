import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { saveApprovalSettings } from "@/server/capacity/approval";
import { integration, mediaCache, request, user } from "@/server/db/schema";
import { saveIntegration } from "@/server/settings";
import { saveStoredDefaults, resetLanguageProfileCache, resolveDefaults } from "@/server/arr";
import { cancelRequest, createRequest, getRequestState, listRequests, probeRequest, reconcileInFlight, refreshRequest, resetSnapshots } from "@/server/requests";
import { STATUS_TTL_MS } from "@/server/arr";

/**
 * Lane 2's evidence, at the seam where it can be deterministic.
 *
 * Every test injects a `fetch`, so no port is opened and each branch is
 * reachable on purpose — including the ones the live probe found by accident
 * (an empty lookup is a 200 with `[]`, a duplicate add is a 400 whose body is an
 * array of validators, and `id: 0` is how "not in the library" is spelled).
 */

const ARR_KEY = "radarr-key-1234567890abcd";
const SONARR_KEY = "sonarr-key-1234567890abcd";
const BOTH_BASES = { radarr: "http://radarr.test:7878", sonarr: "http://sonarr.test:8989" };

type Reply = { status: number; body: unknown };
type Handler = (url: URL, init: RequestInit) => Reply;
type Routes = Record<string, Handler>;

/** `METHOD /api/v3/path` → a reply. An unhandled path is a 404, which arr never sends by accident. */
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

const unreachable = (async () => {
  throw new TypeError("fetch failed");
}) as typeof fetch;

function configureRadarr() {
  saveIntegration({ type: "radarr", label: "Radarr", baseUrl: BOTH_BASES.radarr, secret: ARR_KEY });
  saveStoredDefaults("radarr", { qualityProfileId: 7, rootFolder: "/storage/Movies" });
}

function configureSonarr() {
  saveIntegration({ type: "sonarr", label: "Sonarr", baseUrl: BOTH_BASES.sonarr, secret: SONARR_KEY });
  saveStoredDefaults("sonarr", { qualityProfileId: 4, rootFolder: "/storage/TvShows" });
}

function cacheTitle(tmdbId: number, mediaType: "movie" | "tv", title: string) {
  getDb()
    .insert(mediaCache)
    .values({
      tmdbId,
      mediaType,
      payload: JSON.stringify({
        tmdbId,
        mediaType,
        title,
        overview: "",
        posterPath: "/poster.jpg",
        backdropPath: null,
        year: 1999,
        voteAverage: 8.1,
      }),
      fetchedAt: new Date(),
    })
    .run();
}

const MOVIE_DRAFT = {
  id: 0,
  tmdbId: 603,
  title: "The Matrix",
  year: 1999,
  titleSlug: "the-matrix-603",
  images: [],
  genres: [],
};

const SERIES_LOOKUP_ENTRY = {
  id: 0,
  title: "Game of Thrones",
  tvdbId: 121361,
  year: 2011,
  seasons: [
    { seasonNumber: 0, monitored: false },
    { seasonNumber: 1, monitored: true },
  ],
};

beforeEach(() => {
  const db = getDb();
  db.delete(request).run();
  db.delete(integration).run();
  db.delete(mediaCache).run();
  db.delete(user).run();

  // These tests are about the words a row shows, not about who may ask. The
  // approval gate gets its own file; here every ask is allowed through.
  saveApprovalSettings({ capGb: 0, percentOfFree: 0, autoMovie: true, autoTv: true });
});

describe("a title the library already has", () => {
  it("adopts the library id and never posts", async () => {
    configureRadarr();
    const { fetchImpl, calls } = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [{ id: 1330, tmdbId: 603, hasFile: false }] }),
      "GET /api/v3/movie/1330": () => ({ status: 200, body: { id: 1330, hasFile: false } }),
      "GET /api/v3/queue": () => ({ status: 200, body: { totalRecords: 0 } }),
    });

    const state = await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl });

    expect(calls.some((call) => call.startsWith("POST"))).toBe(false);
    expect(state.status).toBe("requested");
    expect(getDb().select().from(request).all()).toHaveLength(1);
    expect(getDb().select().from(request).get()?.arrId).toBe(1330);
  });

  it("reads a film with a file as ready the moment it is adopted", async () => {
    configureRadarr();
    const { fetchImpl } = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [{ id: 12, tmdbId: 603, hasFile: true }] }),
      "GET /api/v3/movie/12": () => ({ status: 200, body: { id: 12, hasFile: true } }),
      "GET /api/v3/queue": () => ({ status: 200, body: { totalRecords: 0 } }),
    });

    const state = await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl });
    expect(state.status).toBe("ready");
  });
});

describe("a title the library does not have", () => {
  it("looks it up, adds it, and asks arr to search", async () => {
    configureRadarr();
    let posted: Record<string, unknown> | null = null;
    const { fetchImpl } = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [] }),
      "GET /api/v3/movie/lookup": () => ({ status: 200, body: [MOVIE_DRAFT] }),
      "POST /api/v3/movie": (_url, init) => {
        posted = JSON.parse(String(init.body));
        return { status: 201, body: { ...MOVIE_DRAFT, id: 1331 } };
      },
    });

    const state = await createRequest({ mediaType: "movie", tmdbId: 603 }, { id: "u1", name: "Alexandra Whitmore", email: "a@b.test", role: "admin" }, { fetchImpl });

    expect(state.status).toBe("requested");
    expect(posted).not.toBeNull();
    expect(posted).toMatchObject({
      tmdbId: 603,
      qualityProfileId: 7,
      rootFolderPath: "/storage/Movies",
      monitored: true,
      addOptions: { searchForMovie: true, monitor: "movieOnly" },
    });
    const row = getDb().select().from(request).get();
    expect(row?.arrId).toBe(1331);
    expect(row?.requestedBy).toBe("u1");
  });

  it("reads a duplicate 400 as success and adopts the existing id", async () => {
    configureRadarr();
    let libraryReads = 0;
    const { fetchImpl, calls } = stub({
      "GET /api/v3/movie": () => {
        libraryReads += 1;
        // Absent on the first look (which is what made the app post), present
        // afterwards — exactly the shape of a race between two taps.
        return { status: 200, body: libraryReads === 1 ? [] : [{ id: 1331, tmdbId: 603, hasFile: false }] };
      },
      "GET /api/v3/movie/lookup": () => ({ status: 200, body: [MOVIE_DRAFT] }),
      "POST /api/v3/movie": () => ({
        status: 400,
        body: [{ propertyName: "TmdbId", errorMessage: "This movie has already been added", errorCode: "MovieExistsValidator" }],
      }),
      "GET /api/v3/movie/1331": () => ({ status: 200, body: { id: 1331, hasFile: false } }),
      "GET /api/v3/queue": () => ({ status: 200, body: { totalRecords: 0 } }),
    });

    const state = await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl });

    expect(calls.filter((call) => call.startsWith("POST"))).toHaveLength(1);
    expect(state.failure).toBeNull();
    expect(state.status).toBe("requested");
    expect(getDb().select().from(request).get()?.arrId).toBe(1331);
    expect(getDb().select().from(request).all()).toHaveLength(1);
  });

  it("says the title is unknown rather than inventing a request", async () => {
    configureRadarr();
    const { fetchImpl } = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [] }),
      "GET /api/v3/movie/lookup": () => ({ status: 200, body: [] }),
    });

    const state = await createRequest({ mediaType: "movie", tmdbId: 999999 }, null, { fetchImpl });

    expect(state).toMatchObject({ status: "none", failure: "notfound" });
    expect(getDb().select().from(request).all()).toHaveLength(0);
  });

  it("reuses a failed row on retry, ending with one row and one arr record", async () => {
    configureRadarr();
    let attempt = 0;
    const { fetchImpl } = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [] }),
      "GET /api/v3/movie/lookup": () => ({ status: 200, body: [MOVIE_DRAFT] }),
      "POST /api/v3/movie": () => {
        attempt += 1;
        return attempt === 1
          ? { status: 500, body: { message: "boom" } }
          : { status: 201, body: { ...MOVIE_DRAFT, id: 1332 } };
      },
      "GET /api/v3/movie/1332": () => ({ status: 200, body: { id: 1332, hasFile: false } }),
      "GET /api/v3/queue": () => ({ status: 200, body: { totalRecords: 0 } }),
    });

    const first = await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl });
    expect(first.failure).not.toBeNull();

    const second = await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl });
    expect(second.failure).toBeNull();
    expect(getDb().select().from(request).all()).toHaveLength(1);
    expect(getDb().select().from(request).get()?.arrId).toBe(1332);
  });
});

describe("the three words", () => {
  it("says On its way when arr has no file and no queue row", async () => {
    configureRadarr();
    const { fetchImpl } = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [] }),
      "GET /api/v3/movie/lookup": () => ({ status: 200, body: [MOVIE_DRAFT] }),
      "POST /api/v3/movie": () => ({ status: 201, body: { ...MOVIE_DRAFT, id: 5 } }),
    });

    const state = await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl });
    expect(state.status).toBe("requested");
  });

  it("says Downloading only when the queue proves it", async () => {
    configureRadarr();
    const { fetchImpl } = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [] }),
      "GET /api/v3/movie/lookup": () => ({ status: 200, body: [MOVIE_DRAFT] }),
      "POST /api/v3/movie": () => ({ status: 201, body: { ...MOVIE_DRAFT, id: 6 } }),
      "GET /api/v3/movie/6": () => ({ status: 200, body: { id: 6, hasFile: false } }),
      "GET /api/v3/queue": () => ({ status: 200, body: { totalRecords: 1, records: [{ movieId: 6, status: "downloading" }] } }),
    });

    await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl });
    const state = await refreshRequest({ mediaType: "movie", tmdbId: 603 }, { fetchImpl, now: () => Date.now() + STATUS_TTL_MS + 1 });
    expect(state.status).toBe("downloading");
  });

  it("lets a file outrank a queue row that has not drained", async () => {
    configureRadarr();
    const { fetchImpl } = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [] }),
      "GET /api/v3/movie/lookup": () => ({ status: 200, body: [MOVIE_DRAFT] }),
      "POST /api/v3/movie": () => ({ status: 201, body: { ...MOVIE_DRAFT, id: 7 } }),
      "GET /api/v3/movie/7": () => ({ status: 200, body: { id: 7, hasFile: true } }),
      "GET /api/v3/queue": () => ({ status: 200, body: { totalRecords: 1 } }),
    });

    await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl });
    const state = await refreshRequest({ mediaType: "movie", tmdbId: 603 }, { fetchImpl, now: () => Date.now() + STATUS_TTL_MS + 1 });
    expect(state.status).toBe("ready");
  });

  it("keeps a half-downloaded series at On its way, never ready", async () => {
    configureSonarr();
    const { fetchImpl } = stub({
      "GET /api/v3/series/lookup": () => ({ status: 200, body: [SERIES_LOOKUP_ENTRY] }),
      "GET /api/v3/series": () => ({ status: 200, body: [] }),
      "GET /api/v3/languageprofile": () => ({ status: 200, body: [{ id: 1, name: "English" }] }),
      "POST /api/v3/series": () => ({ status: 201, body: { ...SERIES_LOOKUP_ENTRY, id: 175 } }),
      "GET /api/v3/series/175": () => ({
        status: 200,
        body: { id: 175, statistics: { episodeFileCount: 1, totalEpisodeCount: 73 } },
      }),
      "GET /api/v3/queue": () => ({ status: 200, body: { totalRecords: 0 } }),
    });

    await createRequest({ mediaType: "tv", tmdbId: 1399, tvdbId: 121361 }, null, { fetchImpl });
    const state = await refreshRequest({ mediaType: "tv", tmdbId: 1399 }, { fetchImpl, now: () => Date.now() + STATUS_TTL_MS + 1 });
    expect(state.status).toBe("requested");
  });

  it("calls a series ready only when every episode has a file", async () => {
    configureSonarr();
    const { fetchImpl } = stub({
      "GET /api/v3/series/lookup": () => ({ status: 200, body: [SERIES_LOOKUP_ENTRY] }),
      "GET /api/v3/series": () => ({ status: 200, body: [] }),
      "GET /api/v3/languageprofile": () => ({ status: 200, body: [{ id: 1, name: "English" }] }),
      "POST /api/v3/series": () => ({ status: 201, body: { ...SERIES_LOOKUP_ENTRY, id: 175 } }),
      "GET /api/v3/series/175": () => ({
        status: 200,
        body: { id: 175, statistics: { episodeFileCount: 73, totalEpisodeCount: 73 } },
      }),
      "GET /api/v3/queue": () => ({ status: 200, body: { totalRecords: 0 } }),
    });

    await createRequest({ mediaType: "tv", tmdbId: 1399, tvdbId: 121361 }, null, { fetchImpl });
    const state = await refreshRequest({ mediaType: "tv", tmdbId: 1399 }, { fetchImpl, now: () => Date.now() + STATUS_TTL_MS + 1 });
    expect(state.status).toBe("ready");
  });
});

describe("the Sonarr ambiguity", () => {
  const WRONG_FIRST = [
    { id: 0, title: "The Mandalorian", tvdbId: 361753, seasons: [] },
    { id: 0, title: "Ninja Nonsense", tvdbId: 82856, seasons: [] },
  ];

  it("picks the item whose tvdbId matches, not the first one", async () => {
    configureSonarr();
    let posted: Record<string, unknown> | null = null;
    const { fetchImpl } = stub({
      "GET /api/v3/series/lookup": () => ({ status: 200, body: WRONG_FIRST }),
      // The Mandalorian's true id is the second entry's tvdbId, so this asserts
      // the match rather than the order.
      "GET /api/v3/series": () => ({ status: 200, body: [] }),
      "GET /api/v3/languageprofile": () => ({ status: 200, body: [] }),
      "POST /api/v3/series": (_url, init) => {
        posted = JSON.parse(String(init.body));
        return { status: 201, body: { ...WRONG_FIRST[1], id: 900 } };
      },
    });

    await createRequest({ mediaType: "tv", tmdbId: 82856, tvdbId: 82856 }, null, { fetchImpl });
    expect(posted).toMatchObject({ title: "Ninja Nonsense", tvdbId: 82856 });
  });

  it("falls back to the first result when the cache has no external ids", async () => {
    configureSonarr();
    let posted: Record<string, unknown> | null = null;
    const { fetchImpl } = stub({
      "GET /api/v3/series/lookup": () => ({ status: 200, body: WRONG_FIRST }),
      "GET /api/v3/series": () => ({ status: 200, body: [] }),
      "GET /api/v3/languageprofile": () => ({ status: 200, body: [] }),
      "POST /api/v3/series": (_url, init) => {
        posted = JSON.parse(String(init.body));
        return { status: 201, body: { ...WRONG_FIRST[0], id: 901 } };
      },
    });

    await createRequest({ mediaType: "tv", tmdbId: 82856, tvdbId: null }, null, { fetchImpl });
    expect(posted).toMatchObject({ title: "The Mandalorian" });
  });

  it("refuses rather than guesses when a tvdbId is known and nothing matches it", async () => {
    configureSonarr();
    const { fetchImpl, calls } = stub({
      "GET /api/v3/series/lookup": () => ({
        status: 200,
        body: [{ id: 0, title: "Something Else", tvdbId: 42, seasons: [] }],
      }),
    });

    const state = await createRequest({ mediaType: "tv", tmdbId: 82856, tvdbId: 82856 }, null, { fetchImpl });
    expect(state.failure).toBe("notfound");
    expect(calls.some((call) => call.startsWith("POST"))).toBe(false);
  });
});

describe("the TTL and a dead arr", () => {
  it("answers a fresh word without opening a socket", async () => {
    configureRadarr();
    const first = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [] }),
      "GET /api/v3/movie/lookup": () => ({ status: 200, body: [MOVIE_DRAFT] }),
      "POST /api/v3/movie": () => ({ status: 201, body: { ...MOVIE_DRAFT, id: 8 } }),
    });
    await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl: first.fetchImpl });

    const second = stub({});
    const state = await refreshRequest({ mediaType: "movie", tmdbId: 603 }, { fetchImpl: second.fetchImpl });
    expect(second.calls).toHaveLength(0);
    expect(state.status).toBe("requested");
  });

  it("keeps the stored word when arr cannot be reached, and stamps the attempt", async () => {
    configureRadarr();
    const first = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [] }),
      "GET /api/v3/movie/lookup": () => ({ status: 200, body: [MOVIE_DRAFT] }),
      "POST /api/v3/movie": () => ({ status: 201, body: { ...MOVIE_DRAFT, id: 9 } }),
    });
    await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl: first.fetchImpl });

    const later = Date.now() + STATUS_TTL_MS + 1;
    const state = await refreshRequest({ mediaType: "movie", tmdbId: 603 }, { fetchImpl: unreachable, now: () => later });

    expect(state.status).toBe("requested");
    expect(state.stale).toBe(true);
    expect(state.failure).toBe("unreachable");
    // SQLite timestamps land on the second (the column stores whole seconds), so
    // the attempt is asserted to the second rather than to the millisecond.
    expect(Math.floor((state.checkedAt?.getTime() ?? 0) / 1000)).toBe(Math.floor(later / 1000));
  });

  it("does not retry a dead arr within the TTL", async () => {
    configureRadarr();
    const first = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [] }),
      "GET /api/v3/movie/lookup": () => ({ status: 200, body: [MOVIE_DRAFT] }),
      "POST /api/v3/movie": () => ({ status: 201, body: { ...MOVIE_DRAFT, id: 10 } }),
    });
    await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl: first.fetchImpl });

    const later = Date.now() + STATUS_TTL_MS + 1;
    await refreshRequest({ mediaType: "movie", tmdbId: 603 }, { fetchImpl: unreachable, now: () => later });

    const second = stub({});
    await refreshRequest({ mediaType: "movie", tmdbId: 603 }, { fetchImpl: second.fetchImpl, now: () => later + 1_000 });
    expect(second.calls).toHaveLength(0);
  });
});

describe("setup is a designed state", () => {
  it("says unconfigured when no integration row exists", () => {
    const state = getRequestState("movie", 603);
    expect(state).toMatchObject({ status: "none", blocked: "unconfigured" });
  });

  it("says unset when the row exists but no profile was chosen", () => {
    saveIntegration({ type: "radarr", label: "Radarr", baseUrl: BOTH_BASES.radarr, secret: ARR_KEY });
    expect(getRequestState("movie", 603).blocked).toBe("unset");
  });

  it("opens no socket when it is blocked", async () => {
    const { fetchImpl, calls } = stub({});
    const state = await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl });
    expect(state.blocked).toBe("unconfigured");
    expect(calls).toHaveLength(0);
  });
});

describe("the list", () => {
  it("resolves a name and a cached title from SQLite, with no arr call", async () => {
    const now = new Date();
    getDb()
      .insert(user)
      .values({ id: "u1", name: "Alexandra Whitmore", email: "a@b.test", createdAt: now, updatedAt: now })
      .run();
    cacheTitle(603, "movie", "The Matrix");
    getDb()
      .insert(request)
      .values({
        id: "r1",
        mediaType: "movie",
        tmdbId: 603,
        arrId: 1331,
        status: "downloading",
        statusCheckedAt: now,
        statusStale: false,
        lastError: null,
        requestedBy: "u1",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const { fetchImpl, calls } = stub({});
    const items = listRequests();

    expect(calls).toHaveLength(0);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      mediaType: "movie",
      tmdbId: 603,
      status: "downloading",
      title: "The Matrix",
      year: 1999,
      posterPath: "/poster.jpg",
      requestedBy: "Alexandra",
    });
    void fetchImpl;
  });

  it("renders a row whose title was never cached, without inventing one", () => {
    const now = new Date();
    getDb()
      .insert(request)
      .values({
        id: "r2",
        mediaType: "tv",
        tmdbId: 1399,
        arrId: 175,
        status: "requested",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const items = listRequests();
    expect(items[0]).toMatchObject({
      title: null,
      posterPath: null,
      requestedBy: null,
      tvdbId: null,
    });
  });

  it("carries the cached tvdb id, so a retry can still match the series exactly", () => {
    getDb()
      .insert(mediaCache)
      .values({
        tmdbId: 1399,
        mediaType: "tv",
        payload: JSON.stringify({
          tmdbId: 1399,
          mediaType: "tv",
          title: "Game of Thrones",
          posterPath: null,
          externalIds: { tvdbId: 121361 },
        }),
        fetchedAt: new Date(),
      })
      .run();
    getDb()
      .insert(request)
      .values({
        id: "r3",
        mediaType: "tv",
        tmdbId: 1399,
        arrId: null,
        status: "failed",
        lastError: "unreachable",
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();

    expect(listRequests()[0]).toMatchObject({ tvdbId: 121361, status: "failed" });
  });
});

describe("the proactive probe", () => {
  it("adopts a film arr already tracks, and says Already in Radarr", async () => {
    configureRadarr();
    const { fetchImpl, calls } = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [{ id: 1330, tmdbId: 603, hasFile: false }] }),
      "GET /api/v3/movie/1330": () => ({ status: 200, body: { id: 1330, hasFile: false } }),
      "GET /api/v3/queue": () => ({ status: 200, body: { totalRecords: 0 } }),
    });

    const state = await probeRequest({ mediaType: "movie", tmdbId: 603 }, { fetchImpl });

    expect(state.status).toBe("inArr");
    expect(state.failure).toBeNull();
    expect(calls.some((call) => call.startsWith("POST"))).toBe(false);
    // The probe asks the library directly; it never spends the lookup call.
    expect(calls.filter((call) => call.includes("/movie/lookup"))).toHaveLength(0);

    const row = getDb().select().from(request).get();
    expect(row?.origin).toBe("arr");
    expect(row?.arrId).toBe(1330);
    expect(row?.requestedBy).toBeNull();
    expect(listRequests()[0]).toMatchObject({ origin: "arr", status: "inArr" });
  });

  it("lets a file turn a discovered film into Ready to watch", async () => {
    configureRadarr();
    const { fetchImpl } = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [{ id: 12, tmdbId: 603, hasFile: true }] }),
      "GET /api/v3/movie/12": () => ({ status: 200, body: { id: 12, hasFile: true } }),
      "GET /api/v3/queue": () => ({ status: 200, body: { totalRecords: 0 } }),
    });

    const state = await probeRequest({ mediaType: "movie", tmdbId: 603 }, { fetchImpl });
    expect(state.status).toBe("ready");
  });

  it("finds a series by its tvdb id and says Already in Sonarr", async () => {
    configureSonarr();
    const series = { id: 175, tvdbId: 121361, tmdbId: 1399, title: "Game of Thrones" };
    const { fetchImpl, calls } = stub({
      "GET /api/v3/series": () => ({ status: 200, body: [series] }),
      "GET /api/v3/series/175": () => ({
        status: 200,
        body: { ...series, statistics: { episodeFileCount: 0, totalEpisodeCount: 73 } },
      }),
      "GET /api/v3/queue": () => ({ status: 200, body: { totalRecords: 0 } }),
    });

    const state = await probeRequest({ mediaType: "tv", tmdbId: 1399, tvdbId: 121361 }, { fetchImpl });

    expect(state.status).toBe("inArr");
    expect(calls.some((call) => call.startsWith("POST"))).toBe(false);
    expect(getDb().select().from(request).get()?.origin).toBe("arr");
  });

  it("writes nothing when arr does not have the title", async () => {
    configureRadarr();
    const { fetchImpl } = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [] }),
    });

    const state = await probeRequest({ mediaType: "movie", tmdbId: 603 }, { fetchImpl });

    expect(state).toMatchObject({ status: "none", failure: null, blocked: null });
    expect(getDb().select().from(request).all()).toHaveLength(0);
  });

  it("stays silent when arr cannot be reached", async () => {
    configureRadarr();

    const state = await probeRequest({ mediaType: "movie", tmdbId: 603 }, { fetchImpl: unreachable });

    expect(state).toMatchObject({ status: "none", failure: null });
    expect(getDb().select().from(request).all()).toHaveLength(0);
  });

  it("never re-probes a title somebody asked for, and keeps On its way", async () => {
    configureRadarr();
    const first = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [] }),
      "GET /api/v3/movie/lookup": () => ({ status: 200, body: [MOVIE_DRAFT] }),
      "POST /api/v3/movie": () => ({ status: 201, body: { ...MOVIE_DRAFT, id: 44 } }),
    });
    await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl: first.fetchImpl });

    const probe = await probeRequest({ mediaType: "movie", tmdbId: 603 }, { fetchImpl: unreachable });

    expect(probe.status).toBe("requested");
    expect(getDb().select().from(request).get()?.origin).toBe("asked");
  });
});

describe("cancel", () => {
  const ADMIN = { id: "admin-1", role: "admin" as const };
  const ALICE = { id: "user-1", role: "user" as const };
  const BOB = { id: "user-2", role: "user" as const };

  const asked = () =>
    stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [] }),
      "GET /api/v3/movie/lookup": () => ({ status: 200, body: [MOVIE_DRAFT] }),
      "POST /api/v3/movie": () => ({ status: 201, body: { ...MOVIE_DRAFT, id: 44 } }),
    });

  it("takes the film back out of Radarr, clears arrId, and keeps the row", async () => {
    configureRadarr();
    const first = asked();
    await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl: first.fetchImpl });

    const removal = stub({ "DELETE /api/v3/movie/44": () => ({ status: 202, body: {} }) });
    const state = await cancelRequest({ mediaType: "movie", tmdbId: 603 }, ADMIN, { fetchImpl: removal.fetchImpl });

    expect(state.status).toBe("cancelled");
    expect(removal.calls).toContain("DELETE /api/v3/movie/44");
    const row = getDb().select().from(request).get();
    expect(row?.status).toBe("cancelled");
    expect(row?.arrId).toBeNull();
  });

  it("forbids cancelling another user's request or an arr-discovered row", async () => {
    configureRadarr();
    const first = asked();
    await createRequest(
      { mediaType: "movie", tmdbId: 603 },
      { id: ALICE.id, name: "Alice", email: "a@test", role: "user" },
      { fetchImpl: first.fetchImpl },
    );

    const denied = await cancelRequest({ mediaType: "movie", tmdbId: 603 }, BOB, { fetchImpl: unreachable });
    expect(denied.forbidden).toBe(true);
    expect(getDb().select().from(request).get()?.status).toBe("requested");

    // An arr-discovered title cannot be cancelled even by an admin.
    getDb().delete(request).run();
    const probed = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [{ id: 1330, tmdbId: 603, hasFile: false }] }),
      "GET /api/v3/movie/1330": () => ({ status: 200, body: { id: 1330, hasFile: false } }),
      "GET /api/v3/queue": () => ({ status: 200, body: { totalRecords: 0, records: [] } }),
    });
    await probeRequest({ mediaType: "movie", tmdbId: 603 }, { fetchImpl: probed.fetchImpl });
    const deniedArr = await cancelRequest({ mediaType: "movie", tmdbId: 603 }, ADMIN, { fetchImpl: unreachable });
    expect(deniedArr.forbidden).toBe(true);
  });

  it("reads an already-removed title as removed", async () => {
    configureRadarr();
    const first = asked();
    await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl: first.fetchImpl });

    const removal = stub({ "DELETE /api/v3/movie/44": () => ({ status: 404, body: {} }) });
    const state = await cancelRequest({ mediaType: "movie", tmdbId: 603 }, ADMIN, { fetchImpl: removal.fetchImpl });

    expect(state.status).toBe("cancelled");
  });

  it("keeps the word arr proved when the removal fails", async () => {
    configureRadarr();
    const first = asked();
    await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl: first.fetchImpl });

    const removal = stub({ "DELETE /api/v3/movie/44": () => ({ status: 500, body: {} }) });
    const state = await cancelRequest({ mediaType: "movie", tmdbId: 603 }, ADMIN, { fetchImpl: removal.fetchImpl });

    expect(state.status).toBe("requested");
    expect(state.stale).toBe(true);
    expect(getDb().select().from(request).get()?.status).toBe("requested");
  });

  it("is harmless for a title nobody asked for", async () => {
    configureRadarr();
    const state = await cancelRequest({ mediaType: "movie", tmdbId: 603 }, ADMIN, { fetchImpl: unreachable });
    expect(state.status).toBe("none");
    expect(getDb().select().from(request).all()).toHaveLength(0);
  });

  it("can be asked for again once withdrawn, refreshing requester metadata", async () => {
    configureRadarr();
    const first = asked();
    await createRequest(
      { mediaType: "movie", tmdbId: 603 },
      { id: ALICE.id, name: "Alice", email: "a@test", role: "user" },
      { fetchImpl: first.fetchImpl },
    );

    const removal = stub({ "DELETE /api/v3/movie/44": () => ({ status: 202, body: {} }) });
    await cancelRequest({ mediaType: "movie", tmdbId: 603 }, ALICE, { fetchImpl: removal.fetchImpl });

    const again = await createRequest(
      { mediaType: "movie", tmdbId: 603 },
      { id: BOB.id, name: "Bob", email: "b@test", role: "user" },
      { fetchImpl: first.fetchImpl },
    );
    expect(again.status).toBe("requested");
    expect(getDb().select().from(request).get()?.requestedBy).toBe(BOB.id);
  });
});

describe("reconcileInFlight", () => {
  const asked = () =>
    stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [] }),
      "GET /api/v3/movie/lookup": () => ({ status: 200, body: [MOVIE_DRAFT] }),
      "POST /api/v3/movie": () => ({ status: 201, body: { ...MOVIE_DRAFT, id: 44 } }),
    });

  beforeEach(() => resetSnapshots());

  it("flips a row to Ready when the library says the file arrived", async () => {
    configureRadarr();
    const first = asked();
    await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl: first.fetchImpl });

    const library = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [{ id: 44, hasFile: true }] }),
      "GET /api/v3/queue": () => ({ status: 200, body: { totalRecords: 0, records: [] } }),
    });

    const changed = await reconcileInFlight({ fetchImpl: library.fetchImpl, now: () => Date.now() + STATUS_TTL_MS + 1 });

    expect(changed).toBe(1);
    expect(listRequests()[0]?.status).toBe("ready");
    // Read the library once, not once per row.
    expect(library.calls.filter((call) => call.startsWith("GET /api/v3/movie")).length).toBe(1);
  });

  it("says Downloading when the queue holds it and no file exists", async () => {
    configureRadarr();
    const first = asked();
    await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl: first.fetchImpl });

    const library = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [{ id: 44, hasFile: false }] }),
      "GET /api/v3/queue": () => ({ status: 200, body: { totalRecords: 1, records: [{ movieId: 44 }] } }),
    });

    await reconcileInFlight({ fetchImpl: library.fetchImpl, now: () => Date.now() + STATUS_TTL_MS + 1 });
    expect(listRequests()[0]?.status).toBe("downloading");
  });

  it("leaves the row alone when arr cannot be read", async () => {
    configureRadarr();
    const first = asked();
    await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl: first.fetchImpl });

    const changed = await reconcileInFlight({ fetchImpl: unreachable, now: () => Date.now() + STATUS_TTL_MS + 1 });

    expect(changed).toBe(0);
    expect(listRequests()[0]?.status).toBe("requested");
  });

  it("costs nothing when every row was checked inside the TTL", async () => {
    configureRadarr();
    const first = asked();
    await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl: first.fetchImpl });
    await reconcileInFlight({
      fetchImpl: stub({
        "GET /api/v3/movie": () => ({ status: 200, body: [{ id: 44, hasFile: false }] }),
        "GET /api/v3/queue": () => ({ status: 200, body: { records: [] } }),
      }).fetchImpl,
      now: () => Date.now() + STATUS_TTL_MS + 1,
    });

    const second = stub({});
    const changed = await reconcileInFlight({ fetchImpl: second.fetchImpl, now: () => Date.now() + STATUS_TTL_MS + 2 });
    expect(changed).toBe(0);
    expect(second.calls).toHaveLength(0);
  });
});

describe("cancel takes the download off the client first", () => {
  it("clears only matching queue items before removing the film", async () => {
    configureRadarr();
    const first = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [] }),
      "GET /api/v3/movie/lookup": () => ({ status: 200, body: [MOVIE_DRAFT] }),
      "POST /api/v3/movie": () => ({ status: 201, body: { ...MOVIE_DRAFT, id: 44 } }),
    });
    await createRequest({ mediaType: "movie", tmdbId: 603 }, null, { fetchImpl: first.fetchImpl });

    const removal = stub({
      "GET /api/v3/queue": () => ({
        status: 200,
        body: {
          totalRecords: 2,
          records: [
            { id: 99, movieId: 999 },
            { id: 77, movieId: 44 },
          ],
        },
      }),
      "DELETE /api/v3/queue/77": () => ({ status: 200, body: {} }),
      "DELETE /api/v3/queue/99": () => ({ status: 200, body: {} }),
      "DELETE /api/v3/movie/44": () => ({ status: 202, body: {} }),
    });
    const state = await cancelRequest(
      { mediaType: "movie", tmdbId: 603 },
      { id: "admin-1", role: "admin" },
      { fetchImpl: removal.fetchImpl },
    );

    expect(state.status).toBe("cancelled");
    expect(removal.calls.some((call) => call.startsWith("DELETE /api/v3/queue/99"))).toBe(false);
    const queueIndex = removal.calls.findIndex((call) => call.startsWith("DELETE /api/v3/queue/77"));
    const movieIndex = removal.calls.findIndex((call) => call.startsWith("DELETE /api/v3/movie/44"));
    expect(queueIndex).toBeGreaterThanOrEqual(0);
    // The client has to be told before arr forgets which film it was fetching.
    expect(queueIndex).toBeLessThan(movieIndex);
  });
});

describe("Sonarr continuing/season readiness, snapshot safety, blocked re-ask and languageprofile cache", () => {
  beforeEach(() => {
    resetSnapshots();
    resetLanguageProfileCache();
  });

  it("marks a continuing show ready when all aired episodes (episodeCount) have files", async () => {
    configureSonarr();
    const { fetchImpl } = stub({
      "GET /api/v3/series/lookup": () => ({ status: 200, body: [SERIES_LOOKUP_ENTRY] }),
      "GET /api/v3/series": () => ({ status: 200, body: [] }),
      "GET /api/v3/languageprofile": () => ({ status: 200, body: [] }),
      "POST /api/v3/series": () => ({ status: 201, body: { ...SERIES_LOOKUP_ENTRY, id: 175 } }),
      "GET /api/v3/series/175": () => ({
        status: 200,
        body: { id: 175, statistics: { episodeFileCount: 10, episodeCount: 10, totalEpisodeCount: 20 } },
      }),
      "GET /api/v3/queue": () => ({ status: 200, body: { totalRecords: 0, records: [] } }),
    });

    await createRequest({ mediaType: "tv", tmdbId: 1399, tvdbId: 121361 }, null, { fetchImpl });
    const state = await refreshRequest(
      { mediaType: "tv", tmdbId: 1399 },
      { fetchImpl, now: () => Date.now() + STATUS_TTL_MS + 1 },
    );
    expect(state.status).toBe("ready");
  });

  it("evaluates seasonScope readiness strictly against requested seasons", async () => {
    configureSonarr();
    const draft = {
      ...SERIES_LOOKUP_ENTRY,
      seasons: [
        { seasonNumber: 1, monitored: true },
        { seasonNumber: 2, monitored: true },
      ],
    };
    const { fetchImpl } = stub({
      "GET /api/v3/series/lookup": () => ({ status: 200, body: [draft] }),
      "GET /api/v3/series": () => ({ status: 200, body: [] }),
      "GET /api/v3/languageprofile": () => ({ status: 200, body: [] }),
      "POST /api/v3/series": () => ({ status: 201, body: { ...draft, id: 176 } }),
      "GET /api/v3/series/176": () => ({
        status: 200,
        body: {
          id: 176,
          statistics: { episodeFileCount: 8, episodeCount: 18, totalEpisodeCount: 18 },
          seasons: [
            { seasonNumber: 1, statistics: { episodeFileCount: 8, episodeCount: 8, totalEpisodeCount: 8 } },
            { seasonNumber: 2, statistics: { episodeFileCount: 0, episodeCount: 10, totalEpisodeCount: 10 } },
          ],
        },
      }),
      "GET /api/v3/queue": () => ({ status: 200, body: { totalRecords: 0, records: [] } }),
    });

    await createRequest({ mediaType: "tv", tmdbId: 1399, tvdbId: 121361, seasons: [1] }, null, { fetchImpl });
    const state = await refreshRequest(
      { mediaType: "tv", tmdbId: 1399 },
      { fetchImpl, now: () => Date.now() + STATUS_TTL_MS + 1 },
    );
    expect(state.status).toBe("ready");
  });

  it("preserves downloading status when snapshot queue read fails and marks deleted titles stale", async () => {
    configureRadarr();
    const old = new Date(Date.now() - STATUS_TTL_MS - 10_000);
    getDb()
      .insert(request)
      .values([
        {
          id: "r-dl",
          mediaType: "movie",
          tmdbId: 603,
          arrId: 44,
          status: "downloading",
          statusCheckedAt: old,
          statusStale: false,
          lastError: null,
          requestedBy: null,
          origin: "asked",
          createdAt: old,
          updatedAt: old,
        },
        {
          id: "r-gone",
          mediaType: "movie",
          tmdbId: 604,
          arrId: 45,
          status: "requested",
          statusCheckedAt: old,
          statusStale: false,
          lastError: null,
          requestedBy: null,
          origin: "asked",
          createdAt: old,
          updatedAt: old,
        },
      ])
      .run();

    const library = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [{ id: 44, hasFile: false }] }),
      "GET /api/v3/queue": () => ({ status: 500, body: { message: "queue down" } }),
    });

    await reconcileInFlight({ fetchImpl: library.fetchImpl });
    const rows = getDb().select().from(request).all();
    const dl = rows.find((r) => r.id === "r-dl")!;
    const gone = rows.find((r) => r.id === "r-gone")!;
    expect(dl.status).toBe("downloading");
    expect(gone.statusStale).toBe(true);
    expect(gone.lastError).toBe("notfound");
  });

  it("honors setupBlock on re-askable rows when the integration is missing", () => {
    const now = new Date();
    getDb()
      .insert(request)
      .values({
        id: "r-cancelled",
        mediaType: "movie",
        tmdbId: 603,
        arrId: null,
        status: "cancelled",
        requestedBy: null,
        origin: "asked",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const state = getRequestState("movie", 603);
    expect(state.status).toBe("cancelled");
    expect(state.blocked).toBe("unconfigured");
  });

  it("caches Sonarr v4 /languageprofile 404 per baseUrl to skip repeat round-trips", async () => {
    configureSonarr();
    const { fetchImpl, calls } = stub({});

    await resolveDefaults("sonarr", { fetchImpl });
    await resolveDefaults("sonarr", { fetchImpl });

    expect(calls.filter((call) => call.includes("/languageprofile"))).toHaveLength(1);
  });
});
