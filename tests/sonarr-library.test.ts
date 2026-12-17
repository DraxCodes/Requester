import { beforeEach, describe, expect, it } from "vitest";
import {
  fetchSonarrLibrary,
  parseSonarrCalendar,
  parseSonarrSeries,
  readSonarrSnapshot,
  syncSonarrLibrary,
} from "@/server/arr/library";
import { getDb } from "@/server/db";
import { arrEpisode, arrSeries, integration } from "@/server/db/schema";
import { listIntegrations, saveIntegration } from "@/server/settings";

/**
 * The Sonarr half of the vault: the series snapshot and the fourteen-day
 * calendar. The parser is exercised row by row, and the snapshot is proved to
 * replace and to survive a failure.
 */

const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);
const DAY = 86_400_000;

function configureSonarr() {
  const result = saveIntegration({
    type: "sonarr",
    label: "Sonarr",
    baseUrl: "http://sonarr.test:8989",
    secret: "sonarr-api-key",
  });
  if (!result.ok) throw new Error(result.error);
  return listIntegrations().find((row) => row.type === "sonarr")!;
}

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function stub(series: unknown, calendar: unknown) {
  const calls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : String(input));
    calls.push(`${url.pathname}${url.search}`);
    if (init.headers && (init.headers as Record<string, string>)["X-Api-Key"] !== "sonarr-api-key") {
      return reply({ message: "unauthorized" }, 401);
    }
    if (url.pathname === "/api/v3/series") return reply(series);
    if (url.pathname === "/api/v3/calendar") return reply(calendar);
    return reply({ message: "not found" }, 404);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const SERIES = [
  {
    tvdbId: 81797,
    tmdbId: 37854,
    title: "One Piece",
    status: "continuing",
    year: 1999,
    network: "Fuji TV",
    nextAiring: "2026-12-05T01:30:00Z",
  },
  {
    tvdbId: 81189,
    tmdbId: 1396,
    title: "Breaking Bad",
    status: "ended",
    year: 2008,
    network: "AMC",
    nextAiring: null,
  },
];

const CALENDAR = [
  {
    seasonNumber: 1,
    episodeNumber: 4,
    title: "The Pirate King",
    airDateUtc: new Date(NOW + 5 * DAY).toISOString(),
    series: { tvdbId: 81797, tmdbId: 37854, title: "One Piece" },
  },
];

beforeEach(() => {
  const db = getDb();
  db.delete(arrEpisode).run();
  db.delete(arrSeries).run();
  db.delete(integration).run();
});

describe("parsing the Sonarr library", () => {
  it("keeps a series' status, TMDB id and next airing", () => {
    const rows = parseSonarrSeries(SERIES);

    expect(rows).toEqual([
      {
        tvdbId: 81797,
        tmdbId: 37854,
        title: "One Piece",
        status: "continuing",
        year: 1999,
        network: "Fuji TV",
        nextAiring: new Date("2026-12-05T01:30:00Z"),
      },
      {
        tvdbId: 81189,
        tmdbId: 1396,
        title: "Breaking Bad",
        status: "ended",
        year: 2008,
        network: "AMC",
        nextAiring: null,
      },
    ]);
  });

  it("skips a series with no TVDB id and drops a status it does not know", () => {
    const rows = parseSonarrSeries([
      { tmdbId: 37854, title: "No TVDB" },
      { tvdbId: 1, tmdbId: 0, title: "Zero TMDB", status: "paused", nextAiring: "not a date" },
    ]);

    expect(rows).toEqual([
      {
        tvdbId: 1,
        tmdbId: null,
        title: "Zero TMDB",
        status: null,
        year: null,
        network: null,
        nextAiring: null,
      },
    ]);
  });

  it("keeps a calendar row with a season, a number and an air date", () => {
    const rows = parseSonarrCalendar([
      ...CALENDAR,
      { seasonNumber: 1, episodeNumber: 5, airDateUtc: "2026-12-12T01:30:00Z" },
      { episodeNumber: 6, airDateUtc: "2026-12-19T01:30:00Z", series: { tvdbId: 1, title: "X" } },
      { seasonNumber: 1, episodeNumber: 7, series: { tvdbId: 1, title: "X" } },
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      seriesTvdbId: 81797,
      seriesTmdbId: 37854,
      seasonNumber: 1,
      episodeNumber: 4,
      title: "The Pirate King",
    });
  });
});

describe("the Sonarr snapshot", () => {
  it("stores series and the next fourteen days, then reads them back", async () => {
    configureSonarr();
    const { fetchImpl, calls } = stub(SERIES, CALENDAR);

    const result = await syncSonarrLibrary({ fetchImpl, now: () => NOW });

    expect(result).toMatchObject({ ok: true, series: 2, episodes: 1 });
    expect(calls.some((call) => call.startsWith("/api/v3/calendar?start="))).toBe(true);
    expect(calls.some((call) => call.includes("includeSeries=true"))).toBe(true);

    const snapshot = readSonarrSnapshot(NOW);
    expect(snapshot).toMatchObject({
      configured: true,
      readable: true,
      series: 2,
      continuing: 1,
      error: null,
    });
    expect(snapshot.nextEpisodes).toHaveLength(1);
    expect(snapshot.nextEpisodes[0]).toMatchObject({ seriesTvdbId: 81797, episodeNumber: 4 });
  });

  it("drops an episode outside the requested window", async () => {
    configureSonarr();
    const { fetchImpl } = stub(SERIES, [
      ...CALENDAR,
      {
        seasonNumber: 2,
        episodeNumber: 1,
        airDateUtc: new Date(NOW + 30 * DAY).toISOString(),
        series: { tvdbId: 81797, tmdbId: 37854, title: "One Piece" },
      },
    ]);

    const result = await syncSonarrLibrary({ fetchImpl, now: () => NOW });

    expect(result).toMatchObject({ ok: true, episodes: 1 });
  });

  it("keeps the previous rows and records only an enum when Sonarr fails", async () => {
    configureSonarr();
    const good = stub(SERIES, CALENDAR);
    await syncSonarrLibrary({ fetchImpl: good.fetchImpl, now: () => NOW });

    const failing = (async () => reply({ message: "down" }, 500)) as typeof fetch;
    const result = await syncSonarrLibrary({ fetchImpl: failing, now: () => NOW + 60_000 });

    expect(result).toEqual({ ok: false, failure: "rejected" });
    expect(getDb().select().from(arrSeries).all()).toHaveLength(2);
    expect(getDb().select().from(arrEpisode).all()).toHaveLength(1);
    expect(listIntegrations()[0]).toMatchObject({ libraryError: "rejected" });
  });

  it("reports unconfigured without opening a socket", async () => {
    let called = false;
    const fetchImpl = (async () => {
      called = true;
      return reply([]);
    }) as typeof fetch;

    const result = await syncSonarrLibrary({ fetchImpl });

    expect(result).toEqual({ ok: false, failure: "unconfigured" });
    expect(called).toBe(false);
  });

  it("fetches both endpoints in one pass", async () => {
    configureSonarr();
    const { fetchImpl } = stub(SERIES, CALENDAR);

    const result = await fetchSonarrLibrary({ fetchImpl, now: () => NOW });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.series).toHaveLength(2);
    expect(result.episodes).toHaveLength(1);
  });

  it("keeps episodes airing earlier the same UTC day visible in readSonarrSnapshot", async () => {
    configureSonarr();
    const earlierToday = new Date(Date.UTC(2026, 10, 28, 2, 0, 0)).toISOString();
    const { fetchImpl } = stub(SERIES, [
      {
        seasonNumber: 1,
        episodeNumber: 3,
        title: "Aired Earlier Today",
        airDateUtc: earlierToday,
        series: { tvdbId: 81797, tmdbId: 37854, title: "One Piece" },
      },
    ]);

    await syncSonarrLibrary({ fetchImpl, now: () => NOW });
    const snapshot = readSonarrSnapshot(NOW);
    expect(snapshot.nextEpisodes).toHaveLength(1);
    expect(snapshot.nextEpisodes[0]?.title).toBe("Aired Earlier Today");
  });

  it("rejects non-array HTTP 200 responses without wiping the Sonarr snapshot", async () => {
    configureSonarr();
    const good = stub(SERIES, CALENDAR);
    await syncSonarrLibrary({ fetchImpl: good.fetchImpl, now: () => NOW });

    const htmlFetch = (async () =>
      new Response("<html>Proxy Login</html>", { status: 200, headers: { "content-type": "text/html" } })) as typeof fetch;
    const result = await syncSonarrLibrary({ fetchImpl: htmlFetch, now: () => NOW + 60_000 });

    expect(result).toEqual({ ok: false, failure: "rejected" });
    expect(getDb().select().from(arrSeries).all()).toHaveLength(2);
  });
});