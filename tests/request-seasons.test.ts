import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { integration, request } from "@/server/db/schema";
import { saveStoredDefaults } from "@/server/arr";
import { seriesAddBody } from "@/server/arr/payload";
import { createRequest } from "@/server/requests";
import { seasonScopeLabel } from "@/lib/request-copy";
import { saveIntegration } from "@/server/settings";
import { saveApprovalSettings } from "@/server/capacity/approval";

/**
 * Season-level requests: the body Sonarr actually receives, the scope the row
 * remembers, and the words the chip uses. Measured against the draft shape a
 * real `/series/lookup` returns, where every season arrives monitored.
 */

const SONARR_KEY = "sonarr-key-1234567890abcd";

const DRAFT = {
  title: "Andor",
  tvdbId: 393189,
  tmdbId: 83867,
  seasons: [
    { seasonNumber: 0, monitored: true },
    { seasonNumber: 1, monitored: true },
    { seasonNumber: 2, monitored: true },
    { seasonNumber: 3, monitored: true },
  ],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function stub(routes: Record<string, (url: URL) => Response>) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : String(input));
    const method = init.method ?? "GET";
    calls.push({ method, path: url.pathname, body: init.body ? JSON.parse(String(init.body)) : null });
    const handler = routes[`${method} ${url.pathname}`];
    if (!handler) return jsonResponse({ message: "not found" }, 404);
    return handler(url);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function configureSonarr() {
  saveIntegration({ type: "sonarr", label: "Sonarr", baseUrl: "http://sonarr.test:8989", secret: SONARR_KEY });
  saveStoredDefaults("sonarr", { qualityProfileId: 4, rootFolder: "/storage/TvShows" });
}

beforeEach(() => {
  const db = getDb();
  db.delete(request).run();
  db.delete(integration).run();

  // These tests are about the Sonarr body and the stored scope. The approval
  // gate is exercised in its own file, so every ask is let through here.
  saveApprovalSettings({ capGb: 0, percentOfFree: 0, autoMovie: true, autoTv: true });
});

describe("seriesAddBody", () => {
  const defaults = { qualityProfileId: 4, rootFolder: "/storage/TvShows", languageProfileId: null };

  it("monitors only the seasons asked for and omits addOptions.monitor", () => {
    const body = seriesAddBody(DRAFT, defaults, [2]);
    expect(body.seasons).toEqual([
      { seasonNumber: 0, monitored: false },
      { seasonNumber: 1, monitored: false },
      { seasonNumber: 2, monitored: true },
      { seasonNumber: 3, monitored: false },
    ]);
    // Omitting addOptions.monitor makes Sonarr honor seasons[].monitored rather
    // than unmonitoring everything with "none".
    expect((body.addOptions as Record<string, unknown>).monitor).toBeUndefined();
  });

  it("fails cleanly when partial seasons cannot be mapped onto the draft", () => {
    expect(() => seriesAddBody({ title: "Broken", tvdbId: 1 }, defaults, [2])).toThrow();
    expect(() => seriesAddBody(DRAFT, defaults, [99])).toThrow();
  });

  it("keeps the draft's own seasons when the whole series is asked for", () => {
    const body = seriesAddBody(DRAFT, defaults);
    expect(body.seasons).toEqual(DRAFT.seasons);
    expect((body.addOptions as Record<string, unknown>).monitor).toBe("all");
  });

  it("still searches for what it did not monitor", () => {
    const body = seriesAddBody(DRAFT, defaults, [1]);
    expect((body.addOptions as Record<string, unknown>).searchForMissingEpisodes).toBe(true);
    expect((body.addOptions as Record<string, unknown>).ignoreEpisodesWithFiles).toBe(true);
  });
});

describe("createRequest with a season scope", () => {
  it("adds the series with only those seasons monitored and remembers them", async () => {
    configureSonarr();
    const { fetchImpl, calls } = stub({
      "GET /api/v3/series": () => jsonResponse([]),
      "GET /api/v3/series/lookup": () => jsonResponse([DRAFT]),
      "POST /api/v3/series": () => jsonResponse({ ...DRAFT, id: 91 }, 201),
      "GET /api/v3/series/91": () => jsonResponse({ ...DRAFT, id: 91, statistics: { episodeFileCount: 0, totalEpisodeCount: 8 } }),
      "GET /api/v3/queue": () => jsonResponse({ totalRecords: 0, records: [] }),
    });

    const state = await createRequest(
      { mediaType: "tv", tmdbId: 83867, tvdbId: 393189, seasons: [2] },
      null,
      { fetchImpl },
    );

    expect(state.status).toBe("requested");
    expect(state.seasons).toEqual([2]);

    const post = calls.find((call) => call.method === "POST" && call.path === "/api/v3/series");
    expect(post).toBeDefined();
    const seasons = (post?.body as { seasons: { seasonNumber: number; monitored: boolean }[] }).seasons;
    expect(seasons.filter((season) => season.monitored).map((season) => season.seasonNumber)).toEqual([2]);

    const row = getDb().select().from(request).get();
    expect(row?.seasonScope).toBe("[2]");
  });

  it("stores no scope for a whole-series ask", async () => {
    configureSonarr();
    const { fetchImpl } = stub({
      "GET /api/v3/series": () => jsonResponse([]),
      "GET /api/v3/series/lookup": () => jsonResponse([DRAFT]),
      "POST /api/v3/series": () => jsonResponse({ ...DRAFT, id: 92 }, 201),
      "GET /api/v3/series/92": () => jsonResponse({ ...DRAFT, id: 92, statistics: { episodeFileCount: 0, totalEpisodeCount: 8 } }),
      "GET /api/v3/queue": () => jsonResponse({ totalRecords: 0, records: [] }),
    });

    const state = await createRequest({ mediaType: "tv", tmdbId: 83867, tvdbId: 393189 }, null, { fetchImpl });

    expect(state.seasons).toBeNull();
    expect(getDb().select().from(request).get()?.seasonScope).toBeNull();
  });
});

describe("seasonScopeLabel", () => {
  it("names one season", () => {
    expect(seasonScopeLabel([3])).toBe("Season 3");
  });

  it("writes two out in full", () => {
    expect(seasonScopeLabel([2, 1])).toBe("Seasons 1 and 2");
  });

  it("collapses a run of three or more to a range", () => {
    expect(seasonScopeLabel([1, 2, 3, 4])).toBe("Seasons 1–4");
  });

  it("keeps a gap visible", () => {
    expect(seasonScopeLabel([1, 2, 4])).toBe("Seasons 1, 2 and 4");
  });

  it("names season 0 as Specials", () => {
    expect(seasonScopeLabel([0])).toBe("Specials");
    expect(seasonScopeLabel([0, 1, 2])).toBe("Specials and Seasons 1 and 2");
  });

  it("says nothing for a whole-series ask", () => {
    expect(seasonScopeLabel(null)).toBeNull();
    expect(seasonScopeLabel([])).toBeNull();
  });
});