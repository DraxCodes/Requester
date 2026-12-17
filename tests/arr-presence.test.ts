import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/server/db";
import { arrPresence, integration, request } from "@/server/db/schema";
import { saveIntegration } from "@/server/settings";
import {
  ARR_PRESENCE_TTL_MS,
  arrPresenceForTitles,
  ensureArrPresenceFresh,
  parseArrPresence,
  syncArrPresence,
} from "@/server/arr";

/**
 * The presence index's evidence.
 *
 * Two rules carry this feature: cards never open a socket, and a failed refresh
 * keeps the previous index while waiting out the TTL. Every test injects both
 * the fetch and the clock, so neither is timing-dependent.
 */

const NOW = Date.UTC(2026, 10, 30, 12, 0);
const KEY = "radarr-key-1234567890abcd";
const SONARR_KEY = "sonarr-key-1234567890abcd";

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
  saveIntegration({ type: "radarr", label: "Radarr", baseUrl: "http://radarr.test:7878", secret: KEY });
}

function configureSonarr() {
  saveIntegration({ type: "sonarr", label: "Sonarr", baseUrl: "http://sonarr.test:8989", secret: SONARR_KEY });
}

function integrationRow(type: "radarr" | "sonarr") {
  return getDb().select().from(integration).where(eq(integration.type, type)).get() ?? null;
}

beforeEach(() => {
  const db = getDb();
  // Deleting an integration cascades to its presence rows; the explicit delete
  // also covers a row left by a test that never made one.
  db.delete(arrPresence).run();
  db.delete(request).run();
  db.delete(integration).run();
});

describe("parsing one arr library body", () => {
  it("keeps positive ids, drops the rest, and collapses duplicate TMDB ids", () => {
    const rows = parseArrPresence([
      { id: 10, tmdbId: 100, title: "A" },
      { id: 11, tmdbId: 100, title: "duplicate" },
      { id: 0, tmdbId: 101, title: "no arr id" },
      { id: 12, tmdbId: 0, title: "no tmdb id" },
      { id: 13, tmdbId: null },
      null,
      "not a row",
    ]);

    expect(rows).toEqual([{ arrId: 11, tmdbId: 100 }]);
  });

  it("answers an empty body with no rows rather than an error", () => {
    expect(parseArrPresence(null)).toEqual([]);
    expect(parseArrPresence([])).toEqual([]);
    expect(parseArrPresence({ message: "not an array" })).toEqual([]);
  });
});

describe("refreshing the index", () => {
  it("stores films and series under the app's own key", async () => {
    configureRadarr();
    configureSonarr();

    const radarr = stub({
      "GET /api/v3/movie": () => ({
        status: 200,
        body: [
          { id: 10, tmdbId: 100 },
          { id: 11, tmdbId: 100 },
          { id: 12, tmdbId: 102 },
        ],
      }),
    });
    const sonarr = stub({
      "GET /api/v3/series": () => ({ status: 200, body: [{ id: 175, tvdbId: 121361, tmdbId: 1399 }] }),
    });

    expect(await syncArrPresence("radarr", { fetchImpl: radarr.fetchImpl, now: () => NOW })).toMatchObject({
      ok: true,
      titles: 2,
    });
    expect(await syncArrPresence("sonarr", { fetchImpl: sonarr.fetchImpl, now: () => NOW })).toMatchObject({
      ok: true,
      titles: 1,
    });

    const keys = arrPresenceForTitles([
      { mediaType: "movie", tmdbId: 100 },
      { mediaType: "movie", tmdbId: 101 },
      { mediaType: "tv", tmdbId: 1399 },
      { mediaType: "tv", tmdbId: 1400 },
    ]);
    expect(keys).toEqual(new Set(["movie:100", "tv:1399"]));
    expect(integrationRow("radarr")?.presenceCheckedAt?.getTime()).toBe(NOW);
    expect(integrationRow("radarr")?.presenceError).toBeNull();
  });

  it("keeps the previous rows and records only an enum when arr fails", async () => {
    configureRadarr();
    const good = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [{ id: 10, tmdbId: 100 }] }),
    });
    await syncArrPresence("radarr", { fetchImpl: good.fetchImpl, now: () => NOW });

    const failing = stub({
      "GET /api/v3/movie": () => ({ status: 500, body: { message: "boom" } }),
    });
    const result = await syncArrPresence("radarr", { fetchImpl: failing.fetchImpl, now: () => NOW + 1_000 });

    expect(result).toEqual({ ok: false, failure: "rejected" });
    expect(arrPresenceForTitles([{ mediaType: "movie", tmdbId: 100 }])).toEqual(new Set(["movie:100"]));
    expect(integrationRow("radarr")?.presenceError).toBe("rejected");
    // The attempt is stamped on failure too, so the next page view backs off.
    expect(integrationRow("radarr")?.presenceCheckedAt?.getTime()).toBe(NOW + 1_000);
  });

  it("replaces a removed title on the next successful read", async () => {
    configureRadarr();
    const first = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [{ id: 10, tmdbId: 100 }] }),
    });
    await syncArrPresence("radarr", { fetchImpl: first.fetchImpl, now: () => NOW });

    const second = stub({ "GET /api/v3/movie": () => ({ status: 200, body: [] }) });
    await syncArrPresence("radarr", { fetchImpl: second.fetchImpl, now: () => NOW + 1_000 });

    expect(arrPresenceForTitles([{ mediaType: "movie", tmdbId: 100 }])).toEqual(new Set());
  });

  it("counts a request row the app itself got accepted, before the next snapshot", () => {
    const now = new Date(NOW);
    getDb()
      .insert(request)
      .values({
        id: "r1",
        mediaType: "movie",
        tmdbId: 100,
        arrId: 10,
        status: "requested",
        requestedBy: null,
        origin: "arr",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    expect(arrPresenceForTitles([{ mediaType: "movie", tmdbId: 100 }])).toEqual(
      new Set(["movie:100"]),
    );
  });

  it("ignores cancelled, declined, and failed request rows in arrPresenceForTitles", () => {
    const now = new Date(NOW);
    for (const [id, tmdbId, status] of [
      ["r-cancelled", 201, "cancelled"],
      ["r-declined", 202, "declined"],
      ["r-failed", 203, "failed"],
    ] as const) {
      getDb()
        .insert(request)
        .values({
          id,
          mediaType: "movie",
          tmdbId,
          arrId: 10,
          status,
          requestedBy: null,
          origin: "asked",
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }

    expect(
      arrPresenceForTitles([
        { mediaType: "movie", tmdbId: 201 },
        { mediaType: "movie", tmdbId: 202 },
        { mediaType: "movie", tmdbId: 203 },
      ]),
    ).toEqual(new Set());
  });

  it("rejects non-array HTTP 200 responses without wiping existing presence rows", async () => {
    configureRadarr();
    const good = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [{ id: 10, tmdbId: 100 }] }),
    });
    await syncArrPresence("radarr", { fetchImpl: good.fetchImpl, now: () => NOW });

    const htmlFetch = (async () =>
      new Response("<html>Login</html>", { status: 200, headers: { "content-type": "text/html" } })) as typeof fetch;
    expect(await syncArrPresence("radarr", { fetchImpl: htmlFetch, now: () => NOW + 1_000 })).toEqual({
      ok: false,
      failure: "rejected",
    });

    const objectFetch = (async () =>
      new Response(JSON.stringify({ error: "auth" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;
    expect(await syncArrPresence("radarr", { fetchImpl: objectFetch, now: () => NOW + 2_000 })).toEqual({
      ok: false,
      failure: "rejected",
    });

    expect(arrPresenceForTitles([{ mediaType: "movie", tmdbId: 100 }])).toEqual(new Set(["movie:100"]));
  });

  it("does nothing, and opens no socket, when the app has no integration", async () => {
    const { fetchImpl, calls } = stub({});
    const result = await syncArrPresence("radarr", { fetchImpl, now: () => NOW });

    expect(result).toEqual({ ok: false, failure: "unconfigured" });
    expect(calls).toHaveLength(0);
  });
});

describe("the after-paint refresh", () => {
  it("asks once, then leaves a fresh index alone", async () => {
    configureRadarr();
    const first = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [{ id: 10, tmdbId: 100 }] }),
    });
    await ensureArrPresenceFresh({ fetchImpl: first.fetchImpl, now: () => NOW });
    expect(first.calls).toHaveLength(1);

    const second = stub({});
    await ensureArrPresenceFresh({
      fetchImpl: second.fetchImpl,
      now: () => NOW + ARR_PRESENCE_TTL_MS - 1,
    });
    expect(second.calls).toHaveLength(0);

    const third = stub({
      "GET /api/v3/movie": () => ({ status: 200, body: [{ id: 10, tmdbId: 100 }] }),
    });
    await ensureArrPresenceFresh({
      fetchImpl: third.fetchImpl,
      now: () => NOW + ARR_PRESENCE_TTL_MS + 1,
    });
    expect(third.calls).toHaveLength(1);
  });

  it("waits out the TTL after a failure instead of retrying every view", async () => {
    configureRadarr();
    const failing = stub({
      "GET /api/v3/movie": () => ({ status: 500, body: {} }),
    });
    await ensureArrPresenceFresh({ fetchImpl: failing.fetchImpl, now: () => NOW });
    expect(failing.calls).toHaveLength(1);

    const quiet = stub({});
    await ensureArrPresenceFresh({
      fetchImpl: quiet.fetchImpl,
      now: () => NOW + ARR_PRESENCE_TTL_MS - 1,
    });
    expect(quiet.calls).toHaveLength(0);
  });
});