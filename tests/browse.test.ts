import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/server/db";
import { appSetting, mediaCache, seasonCache, shelf } from "@/server/db/schema";
import {
  getBrowseSections,
  getSeason,
  getTitleDetail,
  getTitleRails,
  needsSynopsisRecheck,
  clearSynopsisRechecks,
  SYNOPSIS_RECHECK_MS,
  personRowId,
  searchTitles,
  sectionsOutlook,
  similarRowId,
  fetchRow,
  rowSpecFor,
  type RowId,
  type SeasonDetail,
  type ShelfTitle,
} from "@/server/metadata";
import {
  mergeTitlePayload,
  readSeason,
  SEASON_TTL_MS,
  SHELF_TTL_MS,
  writeRowSnapshot,
  writeSeason,
  writeTitle,
} from "@/server/metadata/cache";
import {
  fetchSearch,
  fetchSeason,
  MAX_SEARCH_PAGE,
  parseSeasonDetail,
  parseTitleDetail,
  TmdbRequestError,
} from "@/server/metadata/tmdb";
import { toSeasonNumber } from "@/lib/media-route";
import { synopsisExcerpt, todayIso } from "@/lib/format";
import { genreBySlug, genreRowId, titleGenres } from "@/lib/genres";
import { saveTmdbCredential } from "@/server/settings";

/**
 * Lane 1's seam, tested through its interface.
 *
 * The pages know `getBrowseSections`, `searchTitles` and `getTitleDetail`, so those
 * are what these tests exercise first. Some deliberate exceptions reach inside:
 * `writeRowSnapshot`, because a cache fixture is the only honest way to make a
 * row stale without waiting six hours; `SHELF_TTL_MS`, so a fixture ages against
 * the real TTL rather than a copy of it that a change would silently leave
 * behind; and `fetchSearch` / `parseTitleDetail` / `MAX_SEARCH_PAGE` /
 * `TmdbRequestError`, which test the transport's own contract - header shape,
 * page clamp, what a malformed payload becomes - because those are decisions the
 * seam must make and a rendered page cannot show.
 */

const V3_KEY = "0123456789abcdef0123456789abcdef";
const V4_TOKEN = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmYWtlIn0.c2lnbmF0dXJl";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const listBody = {
  results: [
    {
      id: 438631,
      media_type: "movie",
      title: "Dune",
      release_date: "2021-09-15",
      overview: "Sand.",
      poster_path: "/dune.jpg",
      vote_average: 7.8,
      genre_ids: [878, 12, 878, "not-an-id"],
    },
    // No title: dropped by every row, whatever fallback type it carries.
    { id: 5, media_type: "movie" },
    { id: 2, title: "Identifiable", media_type: "person", name: "Somebody" },
  ],
};

const searchBody = {
  page: 3,
  total_pages: 12,
  results: [
    { id: 438631, media_type: "movie", title: "Dune", release_date: "2021-09-15", poster_path: "/dune.jpg" },
    { id: 9001, media_type: "person", name: "Somebody" },
    { id: 84773, media_type: "tv", name: "Rings of Power", first_air_date: "2022-09-01" },
    { nonsense: true },
  ],
};

const detailBody = {
  id: 438631,
  title: "Dune",
  overview: "Sand and worms.",
  poster_path: "/dune.jpg",
  release_date: "2021-09-15",
  vote_average: 7.8,
  tagline: "Beyond fear, destiny awaits.",
  runtime: 155,
  status: "Released",
  genres: [{ id: 878, name: "Science Fiction" }, { id: 12, name: "Adventure" }],
  credits: {
    cast: [
      { name: "Timothée Chalamet", character: "Paul", profile_path: "/paul.jpg" },
      { name: "Rebecca Ferguson", character: "Jessica" },
    ],
  },
  videos: {
    results: [
      { key: "ww_Vz7-buOk", name: "Clip: Sand", site: "YouTube", type: "Clip", official: true, size: 1080 },
      { key: "bad", name: "Not an id", site: "YouTube", type: "Trailer", official: true, size: 1080 },
      { key: "JfVOs4VSpmA", name: "Official Trailer", site: "YouTube", type: "Trailer", official: true, size: 1080 },
      { key: "dQw4w9WgXcQ", name: "Official Teaser", site: "YouTube", type: "Teaser", official: true, size: 2160 },
      { key: "aaaaaaaaaaa", name: "Featurette", site: "YouTube", type: "Featurette", official: true, size: 1080 },
      { key: "bbbbbbbbbbb", name: "Vimeo trailer", site: "Vimeo", type: "Trailer", official: true, size: 1080 },
    ],
  },
  external_ids: { imdb_id: "tt1160419", tvdb_id: 4242 },
};

const cardPayload: ShelfTitle = {
  tmdbId: 438631,
  mediaType: "movie",
  title: "Dune",
  overview: "Sand.",
  posterPath: "/dune.jpg",
  backdropPath: "/dune-bg.jpg",
  year: 2021,
  voteAverage: 8.1,
};

beforeEach(() => {
  const db = getDb();
  db.delete(appSetting).run();
  db.delete(shelf).run();
  db.delete(mediaCache).run();
  db.delete(seasonCache).run();
  clearSynopsisRechecks();
  delete process.env.TMDB_API_KEY;
  vi.unstubAllGlobals();
});

describe("search", () => {
  it("does not call upstream for an empty query", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const idle = await searchTitles({ query: "   " });

    expect(idle.state).toBe("idle");
    expect(idle.titles).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports an empty query as idle even with no credential", async () => {
    const idle = await searchTitles({ query: "" });
    expect(idle.state).toBe("idle");
  });

  it("keeps only films and series, and clamps the page", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(searchBody));
    vi.stubGlobal("fetch", fetchMock);

    const result = await searchTitles({ query: "dune", page: 9999 });

    expect(result.state).toBe("fresh");
    expect(result.titles.map((title) => title.title)).toEqual(["Dune", "Rings of Power"]);
    expect(result.page).toBe(MAX_SEARCH_PAGE);

    const [url] = fetchMock.mock.calls[0] as [URL];
    expect(new URL(url.toString()).pathname.endsWith("/search/multi")).toBe(true);
    expect(url.searchParams.get("query")).toBe("dune");
    expect(url.searchParams.get("page")).toBe(String(MAX_SEARCH_PAGE));
    expect(url.searchParams.get("include_adult")).toBe("false");
  });

  it("asks for a page below the bound unchanged", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(searchBody));
    vi.stubGlobal("fetch", fetchMock);

    const result = await searchTitles({ query: "dune", page: 3 });
    expect(result.page).toBe(3);

    const [url] = fetchMock.mock.calls[0] as [URL];
    expect(url.searchParams.get("page")).toBe("3");
  });

  it("sends a v4 token as a header and a v3 key as a parameter", async () => {
    const headerMock = vi.fn().mockResolvedValue(jsonResponse(searchBody));
    await fetchSearch({ value: V4_TOKEN, kind: "bearer", source: "settings" }, { query: "dune", page: 1 }, headerMock);
    const [url, init] = headerMock.mock.calls[0] as [URL, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${V4_TOKEN}`);
    expect(url.searchParams.get("api_key")).toBeNull();

    const keyMock = vi.fn().mockResolvedValue(jsonResponse(searchBody));
    await fetchSearch({ value: V3_KEY, kind: "key", source: "settings" }, { query: "dune", page: 1 }, keyMock);
    const [keyUrl] = keyMock.mock.calls[0] as [URL];
    expect(keyUrl.searchParams.get("api_key")).toBe(V3_KEY);
  });

  it("answers with an empty, honest result when TMDB fails", async () => {
    saveTmdbCredential(V3_KEY);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));

    const result = await searchTitles({ query: "dune" });

    expect(result.state).toBe("error");
    expect(result.titles).toEqual([]);
    expect(result.query).toBe("dune");
  });

  it("names an unconfigured install instead of pretending it searched", async () => {
    const result = await searchTitles({ query: "dune" });
    expect(result.state).toBe("unconfigured");
    expect(result.titles).toEqual([]);
  });
});

function sectionById(sections: Awaited<ReturnType<typeof getBrowseSections>>, id: string) {
  const section = sections.find((candidate) => candidate.id === id);
  if (!section) throw new Error(`no section ${id}`);
  return section;
}

const tvListBody = {
  results: [
    {
      id: 84773,
      media_type: "tv",
      name: "Rings of Power",
      first_air_date: "2022-09-01",
      overview: "Middle-earth.",
      poster_path: "/rings.jpg",
      vote_average: 7.1,
      genre_ids: [10765, 18],
    },
  ],
};

describe("browse sections", () => {
  /** One fetch mock that answers per endpoint, so rows can fail independently. */
  function routedFetch(fail: string[] = []) {
    return vi.fn(async (input: URL) => {
      const path = new URL(input.toString()).pathname;
      for (const prefix of fail) {
        if (path.includes(prefix)) throw new TypeError("fetch failed");
      }
      if (path.includes("/trending/all/week")) return jsonResponse(listBody);
      if (path.includes("/trending/movie/week")) return jsonResponse(listBody);
      if (path.includes("/trending/tv/week")) return jsonResponse(tvListBody);
      if (path.includes("/movie/upcoming")) return jsonResponse(listBody);
      if (path.includes("/tv/on_the_air")) return jsonResponse(tvListBody);
      return jsonResponse({}, 404);
    });
  }

  it("shows three labelled rails, each with its own titles", async () => {
    saveTmdbCredential(V3_KEY);
    vi.stubGlobal("fetch", routedFetch());

    const sections = await getBrowseSections();

    expect(sections.map((section) => section.label)).toEqual([
      "Popular this week",
      "Films in cinemas soon",
      "Airing this week",
    ]);
    expect(sections.map((section) => section.id)).toEqual(["popular", "cinemas", "airing"]);
    expect(sections.every((section) => section.state === "fresh" && section.titles.length === 1)).toBe(true);
  });

  it("drops the series rail and re-sources the popular one under Films", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = routedFetch();
    vi.stubGlobal("fetch", fetchMock);

    const sections = await getBrowseSections({ filter: "films" });

    expect(sections.map((section) => section.label)).toEqual([
      "Popular films this week",
      "Films in cinemas soon",
    ]);
    // The label is the claim; the data has to keep it: a series in the popular
    // rail under Films would be the filter quietly not filtering.
    expect(sections.flatMap((section) => section.titles).every((title) => title.mediaType === "movie")).toBe(
      true,
    );

    const paths = fetchMock.mock.calls.map(([url]) => new URL(url.toString()).pathname);
    expect(paths.some((path) => path.includes("/trending/movie/week"))).toBe(true);
    expect(paths.some((path) => path.includes("/trending/all/week"))).toBe(false);
    expect(paths.some((path) => path.includes("/tv/on_the_air"))).toBe(false);
  });

  it("drops the cinema rail and re-sources the popular one under Series", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = routedFetch();
    vi.stubGlobal("fetch", fetchMock);

    const sections = await getBrowseSections({ filter: "series" });

    expect(sections.map((section) => section.label)).toEqual([
      "Popular series this week",
      "Airing this week",
    ]);
    expect(sections.flatMap((section) => section.titles).every((title) => title.mediaType === "tv")).toBe(true);

    const paths = fetchMock.mock.calls.map(([url]) => new URL(url.toString()).pathname);
    expect(paths.some((path) => path.includes("/trending/tv/week"))).toBe(true);
    expect(paths.some((path) => path.includes("/movie/upcoming"))).toBe(false);
  });

  it("lets one dead rail fail without taking the others down", async () => {
    saveTmdbCredential(V3_KEY);
    vi.stubGlobal("fetch", routedFetch(["/movie/upcoming"]));

    const sections = await getBrowseSections();

    expect(sectionById(sections, "popular").state).toBe("fresh");
    expect(sectionById(sections, "airing").state).toBe("fresh");
    expect(sectionById(sections, "cinemas").state).toBe("error");
    expect(sectionById(sections, "cinemas").titles).toEqual([]);
  });

  it("serves each rail from its own snapshot until that rail is forced", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = routedFetch();
    vi.stubGlobal("fetch", fetchMock);

    await getBrowseSections();
    const calls = fetchMock.mock.calls.length;
    expect(calls).toBe(3);

    await getBrowseSections();
    expect(fetchMock.mock.calls.length).toBe(calls);

    await getBrowseSections({ force: true });
    expect(fetchMock.mock.calls.length).toBe(calls * 2);
  });

  it("reuses a fresh rail and refetches only the stale one", async () => {
    saveTmdbCredential(V3_KEY);
    writeRowSnapshot("trending-movie-week", [cardPayload], new Date());
    // Older than the rail TTL, so this one has to go upstream while the other
    // does not - which is the whole point of per-rail snapshots.
    writeRowSnapshot(
      "films-upcoming",
      [{ ...cardPayload, tmdbId: 1 }],
      new Date(Date.now() - SHELF_TTL_MS - 60_000),
    );

    const fetchMock = routedFetch();
    vi.stubGlobal("fetch", fetchMock);

    const sections = await getBrowseSections({ filter: "films" });

    // Both are fresh *after* the call: one was served from a snapshot, the other
    // was replaced. What the test is about is the call log below.
    expect(sectionById(sections, "popular").state).toBe("fresh");
    expect(sectionById(sections, "cinemas").state).toBe("fresh");

    const paths = fetchMock.mock.calls.map(([url]) => new URL(url.toString()).pathname);
    expect(paths.some((path) => path.includes("/trending/movie/week"))).toBe(false);
    expect(paths.some((path) => path.includes("/movie/upcoming"))).toBe(true);
  });

  it("degrades a failing rail to its saved snapshot while its siblings render", async () => {
    saveTmdbCredential(V3_KEY);
    writeRowSnapshot(
      "films-upcoming",
      [{ ...cardPayload, tmdbId: 1, title: "Saved Film" }],
      new Date(Date.now() - SHELF_TTL_MS - 60_000),
    );

    vi.stubGlobal("fetch", routedFetch(["/movie/upcoming"]));

    const sections = await getBrowseSections();

    // The promise a stale rail makes: it keeps the list it had, says it is old,
    // and does not take the other two rails with it.
    expect(sectionById(sections, "cinemas").state).toBe("stale");
    expect(sectionById(sections, "cinemas").titles.map((title) => title.title)).toEqual(["Saved Film"]);
    expect(sectionById(sections, "popular").state).toBe("fresh");
    expect(sectionById(sections, "airing").state).toBe("fresh");
  });

  it("reports every rail as unconfigured when there is no key", async () => {
    const sections = await getBrowseSections();
    expect(sections.every((section) => section.state === "unconfigured" && section.titles.length === 0)).toBe(
      true,
    );
    expect(sectionsOutlook(sections)).toBe("unconfigured");
  });

  it("reads a page with no titles as one story, not three", async () => {
    // Fresh and empty is TMDB answering; anything else is a page that failed.
    expect(sectionsOutlook([{ id: "popular", label: "", titles: [], state: "fresh" }])).toBe("fresh");
    expect(
      sectionsOutlook([
        { id: "popular", label: "", titles: [], state: "error" },
        { id: "cinemas", label: "", titles: [], state: "fresh" },
      ]),
    ).toBe("error");
  });
});

/**
 * Genre rows are ordinary `shelf` snapshots behind a parameterised id. The seam
 * is tested where it is used: a slug becomes two labelled rails, the discover
 * parameters keep TMDB's two vocabularies apart, and one dead endpoint costs
 * one rail rather than the page.
 */
describe("genre rows", () => {
  function discoverFetch(fail: string[] = []) {
    return vi.fn(async (input: URL) => {
      const url = new URL(input.toString());
      const path = url.pathname;
      for (const prefix of fail) {
        if (path.includes(prefix)) throw new TypeError("fetch failed");
      }
      // Each cut asks a different question and answers different titles, so the
      // sibling rails cannot accidentally lean on one another's fixture.
      const cut =
        url.searchParams.get("vote_count.lte") === "500"
          ? "gems"
          : url.searchParams.get("sort_by") === "vote_average.desc"
            ? "top"
            : "popular";
      const offset = (url.searchParams.get("with_genres") ?? "878") === "10765" ? 100 : 0;
      if (path.includes("/discover/movie")) {
        return jsonResponse({
          results: [{ ...listBody.results[0], id: (offset || 1) + (cut === "top" ? 10 : cut === "gems" ? 20 : 0), title: `${cut} film` }],
        });
      }
      if (path.includes("/discover/tv")) {
        return jsonResponse({
          results: [
            {
              ...tvListBody.results[0],
              id: 200 + (cut === "top" ? 10 : cut === "gems" ? 20 : 0),
              name: `${cut} series`,
            },
          ],
        });
      }
      return jsonResponse({}, 404);
    });
  }

  it("keeps list genre ids, de-duplicated and numeric", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(listBody));

    const titles = await fetchRow(
      { value: V3_KEY, kind: "key", source: "settings" },
      "trending-week",
      fetchMock,
    );

    expect(titles[0]?.genreIds).toEqual([878, 12]);
  });

  it("keeps detail ids only when every name has one", () => {
    const aligned = parseTitleDetail(
      {
        genres: [
          { id: 878, name: "Science Fiction" },
          { id: 12, name: "Adventure" },
        ],
      },
      "movie",
      1,
    );
    expect(aligned.genres).toEqual(["Science Fiction", "Adventure"]);
    expect(aligned.genreIds).toEqual([878, 12]);

    const unaligned = parseTitleDetail(
      { genres: [{ id: 878, name: "Science Fiction" }, { name: "Adventure" }] },
      "movie",
      1,
    );
    // Names still render. An empty id list is a confirmed answer, not silence:
    // silence would let a merge keep ids from an older list payload and pair
    // them with these names by position, putting the wrong link on a chip.
    expect(unaligned.genres).toEqual(["Science Fiction", "Adventure"]);
    expect(unaligned.genreIds).toEqual([]);
  });

  it("does not let a stale id list mis-link a chip after a merge", () => {
    // A cached card from a list: Action, Adventure, Science Fiction.
    const cached: ShelfTitle = { ...cardPayload, genreIds: [28, 12, 878] };
    // A detail whose names are ordered differently and carry no ids.
    const detail = parseTitleDetail(
      { genres: [{ name: "Science Fiction" }, { name: "Adventure" }] },
      "movie",
      cached.tmdbId,
    );

    const merged = mergeTitlePayload(cached, detail, {
      tmdbId: cached.tmdbId,
      mediaType: "movie",
    });

    expect(merged.genreIds).toEqual([]);
    expect(titleGenres("movie", merged.genres, merged.genreIds)).toEqual([
      { name: "Science Fiction", genre: genreBySlug("sci-fi") },
      { name: "Adventure", genre: genreBySlug("adventure") },
    ]);
  });

  it("merges genre ids the same way it merges names", () => {
    const base: ShelfTitle = {
      ...cardPayload,
      genres: ["Science Fiction"],
      genreIds: [878],
    };
    const identity = { tmdbId: 438631, mediaType: "movie" as const };

    expect(mergeTitlePayload(base, { genreIds: [] }, identity).genreIds).toEqual([]);
    expect(mergeTitlePayload(base, {}, identity).genreIds).toEqual([878]);
  });

  it("resolves a paired genre into the six sibling rails", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = discoverFetch();
    vi.stubGlobal("fetch", fetchMock);

    const sections = await getBrowseSections({ genre: "sci-fi" });

    expect(sections.map((section) => section.id)).toEqual([
      "genre-films-popular",
      "genre-series-popular",
      "genre-films-top-rated",
      "genre-series-top-rated",
      "genre-films-hidden-gems",
      "genre-series-hidden-gems",
    ]);
    expect(sections.map((section) => section.label)).toEqual([
      "Popular sci-fi films",
      "Popular sci-fi & fantasy series",
      "Top rated sci-fi films",
      "Top rated sci-fi & fantasy series",
      "Hidden gem sci-fi films",
      "Hidden gem sci-fi & fantasy series",
    ]);
    expect(sections.every((section) => section.state === "fresh")).toBe(true);

    const urls = fetchMock.mock.calls.map(([input]) => new URL(input.toString()));
    expect(urls).toHaveLength(6);
    const movie = urls.find((url) => url.pathname.endsWith("/discover/movie"));
    const tv = urls.find((url) => url.pathname.endsWith("/discover/tv"));
    expect(movie?.searchParams.get("with_genres")).toBe("878");
    expect(movie?.searchParams.get("include_adult")).toBe("false");
    expect(movie?.searchParams.get("region")).toBe("GB");

    const moviePopular = urls.find(
      (url) => url.pathname.endsWith("/discover/movie") && url.searchParams.get("sort_by") === "popularity.desc",
    );
    const movieTop = urls.find(
      (url) => url.pathname.endsWith("/discover/movie") && url.searchParams.get("sort_by") === "vote_average.desc",
    );
    expect(moviePopular?.searchParams.get("primary_release_date.gte")).toBeNull();
    expect(tv?.searchParams.get("first_air_date.gte")).toBeNull();
    // top-rated carries a vote floor; hidden gems narrows to a vote band.
    expect(
      urls
        .filter(
          (url) =>
            url.pathname.endsWith("/discover/movie") &&
            url.searchParams.get("vote_count.gte") === "100",
        )
        .length,
    ).toBe(1);
    expect(
      urls.some(
        (url) =>
          url.pathname.endsWith("/discover/tv") &&
          url.searchParams.get("vote_count.gte") === "50" &&
          url.searchParams.get("vote_count.lte") === "500" &&
          url.searchParams.get("vote_average.gte") === "6.5",
      ),
    ).toBe(true);
    expect(movieTop).toBeDefined();
  });

  it("asks for coming soon with the right date field per kind", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = discoverFetch();
    vi.stubGlobal("fetch", fetchMock);

    const sections = await getBrowseSections({ genre: "sci-fi", sort: "upcoming" });

    expect(sections.map((section) => section.label)).toEqual([
      "Sci-fi films coming soon",
      "Sci-fi & fantasy series coming soon",
    ]);

    const urls = fetchMock.mock.calls.map(([input]) => new URL(input.toString()));
    const movie = urls.find((url) => url.pathname.endsWith("/discover/movie"));
    const tv = urls.find((url) => url.pathname.endsWith("/discover/tv"));
    const today = todayIso();
    expect(movie?.searchParams.get("primary_release_date.gte")).toBe(today);
    expect(tv?.searchParams.get("first_air_date.gte")).toBe(today);
  });

  it("narrows to one kind, and has no rail for a missing counterpart", async () => {
    saveTmdbCredential(V3_KEY);
    vi.stubGlobal("fetch", discoverFetch());

    const films = await getBrowseSections({ genre: "sci-fi", filter: "films" });
    expect(films.map((section) => section.id)).toEqual([
      "genre-films-popular",
      "genre-films-top-rated",
      "genre-films-hidden-gems",
      "genre-films-upcoming",
    ]);

    const series = await getBrowseSections({ genre: "sci-fi", filter: "series" });
    expect(series.map((section) => section.id)).toEqual([
      "genre-series-popular",
      "genre-series-top-rated",
      "genre-series-hidden-gems",
      "genre-series-upcoming",
    ]);

    // Horror is a film genre; Series must not invent an empty TV rail.
    const horrorSeries = await getBrowseSections({ genre: "horror", filter: "series" });
    expect(horrorSeries).toEqual([]);
  });

  it("caches each (genre, kind, cut) row separately", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = discoverFetch();
    vi.stubGlobal("fetch", fetchMock);

    await getBrowseSections({ genre: "sci-fi" });
    expect(fetchMock.mock.calls.length).toBe(6);

    await getBrowseSections({ genre: "sci-fi" });
    expect(fetchMock.mock.calls.length).toBe(6);

    // A different cut is a different row, not a reuse of the popular one.
    await getBrowseSections({ genre: "sci-fi", sort: "upcoming" });
    expect(fetchMock.mock.calls.length).toBe(8);
  });

  it("keeps a saved genre rail when discover fails", async () => {
    saveTmdbCredential(V3_KEY);
    const old = new Date(Date.now() - SHELF_TTL_MS - 60_000);
    writeRowSnapshot(
      genreRowId("movie", 878, "popular"),
      [{ ...cardPayload, title: "Saved Sci-Fi" }],
      old,
    );
    writeRowSnapshot(
      genreRowId("tv", 10765, "popular"),
      [{ ...cardPayload, mediaType: "tv", tmdbId: 2, title: "Saved Series" }],
      old,
    );

    vi.stubGlobal("fetch", discoverFetch(["/discover/movie"]));
    const sections = await getBrowseSections({ genre: "sci-fi" });

    expect(sections[0]?.state).toBe("stale");
    expect(sections[0]?.titles.map((title) => title.title)).toEqual(["Saved Sci-Fi"]);
    expect(sections[1]?.state).toBe("fresh");
  });

  it("drops an optional cut whose answer is empty without failing the page", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = vi.fn(async (input: URL) => {
      const url = new URL(input.toString());
      // Only the popular cut answers; top rated and hidden gems are empty.
      if (url.searchParams.get("sort_by") === "popularity.desc") {
        return jsonResponse(url.pathname.endsWith("/discover/movie") ? listBody : tvListBody);
      }
      return jsonResponse({ results: [] });
    });
    vi.stubGlobal("fetch", fetchMock);

    const sections = await getBrowseSections({ genre: "sci-fi" });

    expect(sections.map((section) => section.id)).toEqual([
      "genre-films-popular",
      "genre-series-popular",
    ]);
    expect(sections.every((section) => section.state === "fresh")).toBe(true);
  });

  it("removes titles repeated across sibling genre rails", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = vi.fn(async (input: URL) => {
      const url = new URL(input.toString());
      // Three distinct films per cut, but Dune is returned by every cut.
      const results = [
        { ...listBody.results[0], id: 438631, title: "Dune" },
        { ...listBody.results[0], id: 1001 + (url.searchParams.get("sort_by") === "popularity.desc" ? 0 : 10), title: `Other ${url.searchParams.get("sort_by")}` },
        { ...listBody.results[0], id: 2001 + (url.searchParams.get("vote_count.gte") === "100" ? 0 : 20), title: `Third ${url.searchParams.get("sort_by")}` },
      ];
      if (url.pathname.includes("/discover/movie")) return jsonResponse({ results });
      return jsonResponse({ results: [] });
    });
    vi.stubGlobal("fetch", fetchMock);

    const sections = await getBrowseSections({ genre: "sci-fi", filter: "films" });
    const ids = sections.flatMap((section) => section.titles.map((title) => title.tmdbId));
    expect(ids.filter((id) => id === 438631)).toHaveLength(1);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("falls back to the fixed rails for an unknown genre", async () => {
    // No credential: the fixed rows answer "unconfigured" without a request,
    // which is enough to prove the fallback happened.
    const sections = await getBrowseSections({ genre: "banana" });
    expect(sections.map((section) => section.label)).toEqual([
      "Popular this week",
      "Films in cinemas soon",
      "Airing this week",
    ]);
  });

  it("builds a discover spec and rejects a malformed genre row", () => {
    const spec = rowSpecFor(genreRowId("movie", 878, "upcoming"), "2026-11-28");
    expect(spec.path).toBe("/discover/movie");
    expect(spec.params).toMatchObject({
      with_genres: "878",
      sort_by: "popularity.desc",
      include_adult: "false",
      region: "GB",
      "primary_release_date.gte": "2026-11-28",
    });

    expect(() => rowSpecFor("genre:movie:x:popular" as RowId)).toThrow(/Unknown metadata row/);
  });
});

/**
 * Seasonal rows are ordinary `shelf` snapshots behind an allowlisted row id.
 * The window is the only calendar logic, so these tests pin it with an injected
 * clock: active Christmas draws four rails, off-season draws none and makes no
 * upstream call, and the default browse page gets one preview only in season.
 */
describe("seasonal rows", () => {
  function seasonalFetch(fail: string[] = []) {
    let nth = 0;
    return vi.fn(async (input: URL) => {
      const url = new URL(input.toString());
      const path = url.pathname;
      for (const prefix of fail) {
        if (path.includes(prefix)) throw new TypeError("fetch failed");
      }
      if (path.includes("/discover/movie")) {
        nth += 1;
        return jsonResponse({
          results: [{ ...listBody.results[0], id: 7000 + nth, title: `Seasonal film ${nth}` }],
        });
      }
      if (path.includes("/discover/tv")) {
        nth += 1;
        return jsonResponse({
          results: [
            { ...tvListBody.results[0], id: 8000 + nth, name: `Seasonal series ${nth}` },
          ],
        });
      }
      if (path.includes("/trending/all/week")) return jsonResponse(listBody);
      if (path.includes("/movie/upcoming")) return jsonResponse(listBody);
      if (path.includes("/tv/on_the_air")) return jsonResponse(tvListBody);
      return jsonResponse({}, 404);
    });
  }

  const christmas = new Date("2026-12-16T12:00:00Z");
  const summer = new Date("2026-07-04T12:00:00Z");
  const offSeason = new Date("2026-03-20T12:00:00Z");

  it("draws four rails for an active season and uses its keyword and vote floor", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = seasonalFetch();
    vi.stubGlobal("fetch", fetchMock);

    const sections = await getBrowseSections({ season: "christmas", now: christmas });

    expect(sections.map((section) => section.id)).toEqual([
      "season-films-popular",
      "season-series-popular",
      "season-films-top-rated",
      "season-series-top-rated",
    ]);
    expect(sections.map((section) => section.label)).toEqual([
      "Popular Christmas films",
      "Popular Christmas series",
      "Top rated Christmas films",
      "Top rated Christmas series",
    ]);
    expect(sections.every((section) => section.state === "fresh")).toBe(true);

    const urls = fetchMock.mock.calls.map(([input]) => new URL(input.toString()));
    expect(urls).toHaveLength(4);
    for (const url of urls) {
      expect(url.searchParams.get("with_keywords")).toBe("207317");
      expect(url.searchParams.get("include_adult")).toBe("false");
    }
    expect(
      urls.some(
        (url) =>
          url.pathname.endsWith("/discover/movie") &&
          url.searchParams.get("sort_by") === "vote_average.desc" &&
          url.searchParams.get("vote_count.gte") === "100",
      ),
    ).toBe(true);
    expect(
      urls.some(
        (url) =>
          url.pathname.endsWith("/discover/tv") &&
          url.searchParams.get("sort_by") === "popularity.desc" &&
          url.searchParams.get("vote_count.gte") === "50",
      ),
    ).toBe(true);
  });

  it("narrows to the kind filter's two seasonal rails", async () => {
    saveTmdbCredential(V3_KEY);
    vi.stubGlobal("fetch", seasonalFetch());

    const films = await getBrowseSections({ season: "christmas", filter: "films", now: christmas });
    expect(films.map((section) => section.id)).toEqual(["season-films-popular", "season-films-top-rated"]);
    expect(films.every((section) => section.titles.every((title) => title.mediaType === "movie"))).toBe(true);
  });

  it("makes no upstream call and draws no rail for an off-season slug", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = seasonalFetch();
    vi.stubGlobal("fetch", fetchMock);

    const sections = await getBrowseSections({ season: "christmas", now: offSeason });

    expect(sections).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never leaks a cached seasonal row off-season", async () => {
    saveTmdbCredential(V3_KEY);
    writeRowSnapshot(
      "season:christmas:movie:popular" as RowId,
      [{ ...cardPayload, title: "Cached Christmas" }],
      new Date(),
    );

    const sections = await getBrowseSections({ season: "christmas", now: offSeason });
    expect(sections).toEqual([]);
  });

  it("adds one seasonal preview rail to the default page only while in season", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = seasonalFetch();
    vi.stubGlobal("fetch", fetchMock);

    const inSeason = await getBrowseSections({ withSeasonPreview: true, now: christmas });
    expect(inSeason.map((section) => section.id)).toEqual(["popular", "cinemas", "airing", "season-preview"]);
    expect(inSeason.at(-1)?.label).toBe("Christmas picks");

    await getBrowseSections({ withSeasonPreview: true, now: offSeason });
    // The default rows are cached from the first call, so no third seasonal
    // call appears; the off-season render only asked for the fixed rows (warm).
    const paths = fetchMock.mock.calls.map(([url]) => new URL(url.toString()).pathname);
    expect(paths.filter((path) => path.includes("/discover/"))).toHaveLength(1);
  });

  it("gives the preview the kind filter's noun and media type", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = seasonalFetch();
    vi.stubGlobal("fetch", fetchMock);

    const series = await getBrowseSections({
      filter: "series",
      withSeasonPreview: true,
      now: summer,
    });
    expect(series.at(-1)?.label).toBe("Summer series");
    const discover = fetchMock.mock.calls
      .map(([url]) => new URL(url.toString()))
      .find((url) => url.pathname.includes("/discover/tv"));
    expect(discover?.searchParams.get("with_keywords")).toBe("13088");
  });

  it("drops the preview when its row answers empty", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = vi.fn(async (input: URL) => {
      const url = new URL(input.toString());
      if (url.pathname.includes("/discover/")) return jsonResponse({ results: [] });
      if (url.pathname.includes("/trending/all/week")) return jsonResponse(listBody);
      if (url.pathname.includes("/movie/upcoming")) return jsonResponse(listBody);
      if (url.pathname.includes("/tv/on_the_air")) return jsonResponse(tvListBody);
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    const sections = await getBrowseSections({ withSeasonPreview: true, now: christmas });
    expect(sections.map((section) => section.id)).toEqual(["popular", "cinemas", "airing"]);
  });

  it("falls back to the default page for an unknown season", async () => {
    const sections = await getBrowseSections({ season: "banana" });
    expect(sections.map((section) => section.label)).toEqual([
      "Popular this week",
      "Films in cinemas soon",
      "Airing this week",
    ]);
  });

  it("lets a valid season own the page when a URL carries a genre too", async () => {
    saveTmdbCredential(V3_KEY);
    vi.stubGlobal("fetch", seasonalFetch());

    const sections = await getBrowseSections({ season: "christmas", genre: "sci-fi", now: christmas });

    expect(sections.map((section) => section.id)).toEqual([
      "season-films-popular",
      "season-series-popular",
      "season-films-top-rated",
      "season-series-top-rated",
    ]);
  });

  it("builds a seasonal discover spec and rejects a malformed row", () => {
    const spec = rowSpecFor("season:christmas:movie:popular" as RowId);
    expect(spec.path).toBe("/discover/movie");
    expect(spec.params).toMatchObject({
      with_keywords: "207317",
      sort_by: "popularity.desc",
      include_adult: "false",
      region: "GB",
    });
    expect(spec.params["vote_count.gte"]).toBe("50");

    expect(() => rowSpecFor("season:christmas:movie:popularity" as RowId)).toThrow(/Unknown metadata row/);
    expect(() => rowSpecFor("season:banana:movie:popular" as RowId)).toThrow(/Unknown metadata row/);
  });
});

describe("title detail", () => {
  it("enriches a card payload and keeps the card's own fields", async () => {
    saveTmdbCredential(V3_KEY);
    writeRowSnapshot("trending-week", [cardPayload], new Date());

    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(detailBody));
    vi.stubGlobal("fetch", fetchMock);

    const result = await getTitleDetail({ mediaType: "movie", tmdbId: 438631 });

    expect(result.state).toBe("fresh");
    expect(result.title).toMatchObject({
      title: "Dune",
      runtimeMinutes: 155,
      tagline: "Beyond fear, destiny awaits.",
      genres: ["Science Fiction", "Adventure"],
    });
    expect(result.title?.cast?.[0]).toEqual({
      name: "Timothée Chalamet",
      character: "Paul",
      profilePath: "/paul.jpg",
    });
    expect(result.title?.trailers).toEqual([
      { key: "JfVOs4VSpmA", name: "Official Trailer", type: "Trailer" },
      { key: "dQw4w9WgXcQ", name: "Official Teaser", type: "Teaser" },
      { key: "ww_Vz7-buOk", name: "Clip: Sand", type: "Clip" },
    ]);
    // The TVDB id is what lets a series request survive a `tmdb:` lookup that
    // answers with more than one item. Only that id is kept.
    expect(result.title?.externalIds).toEqual({ tvdbId: 4242 });
    expect(result.title?.externalIds).not.toHaveProperty("imdbId");

    const [url] = fetchMock.mock.calls[0] as [URL];
    expect(new URL(url.toString()).pathname.endsWith("/movie/438631")).toBe(true);
    expect(url.searchParams.get("append_to_response")).toBe("credits,external_ids,videos");
  });

  it("sends a v4 token as a header on a detail read too", async () => {
    saveTmdbCredential(V4_TOKEN);

    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(detailBody));
    vi.stubGlobal("fetch", fetchMock);

    const result = await getTitleDetail({ mediaType: "movie", tmdbId: 438631 });
    expect(result.state).toBe("fresh");

    // The credential shape decides the transport, and the detail endpoint is a
    // different URL from search: both shapes have to reach both, or an install
    // configured with the other one works on one screen and not the next.
    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${V4_TOKEN}`);
    expect(url.searchParams.get("api_key")).toBeNull();
  });

  it("does not delete a known field when the detail payload omits it", async () => {
    saveTmdbCredential(V3_KEY);
    writeRowSnapshot("trending-week", [cardPayload], new Date());

    // No `overview`, no `poster_path`, no `vote_average` in the answer.
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({ id: 438631, title: "Dune", runtime: 155, genres: [{ name: "Science Fiction" }] }),
      ),
    );

    const result = await getTitleDetail({ mediaType: "movie", tmdbId: 438631 });

    expect(result.title?.overview).toBe("Sand.");
    expect(result.title?.posterPath).toBe("/dune.jpg");
    expect(result.title?.voteAverage).toBeCloseTo(8.1);
    expect(result.title?.runtimeMinutes).toBe(155);
  });

  it("shows what it had when a stale preview cannot be refreshed", async () => {
    saveTmdbCredential(V3_KEY);
    // A detail payload older than the TTL, so the read tries upstream.
    writeRowSnapshot(
      "trending-week",
      [{ ...cardPayload, runtimeMinutes: 155, genres: ["Science Fiction"] }],
      new Date(Date.now() - SHELF_TTL_MS - 60_000),
    );

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    const result = await getTitleDetail({ mediaType: "movie", tmdbId: 438631 });

    expect(result.state).toBe("stale");
    expect(result.title?.title).toBe("Dune");
    expect(result.title?.runtimeMinutes).toBe(155);
  });

  it("does not call upstream for a fresh detail payload", async () => {
    saveTmdbCredential(V3_KEY);
    writeRowSnapshot(
      "trending-week",
      [{ ...cardPayload, runtimeMinutes: 155, genres: ["Science Fiction"] }],
      new Date(),
    );

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await getTitleDetail({ mediaType: "movie", tmdbId: 438631 });

    expect(result.state).toBe("fresh");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not refetch a cached title just because it predates external ids", async () => {
    saveTmdbCredential(V3_KEY);
    // Enriched before `external_ids` existed: a full detail payload, no ids.
    writeTitle({ ...cardPayload, runtimeMinutes: 155, genres: ["Science Fiction"] }, new Date());

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await getTitleDetail({ mediaType: "movie", tmdbId: 438631 });

    // A missing id is not a missing detail page: refetching every cached title
    // to gain one would be a TMDB call per person for no visible change.
    expect(result.state).toBe("fresh");
    expect(result.title?.externalIds).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps a cached external id when a later payload omits it", async () => {
    saveTmdbCredential(V3_KEY);
    writeTitle(
      { ...cardPayload, runtimeMinutes: 155, genres: ["Science Fiction"], externalIds: { tvdbId: 4242 } },
      new Date(Date.now() - SHELF_TTL_MS - 60_000),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({ id: 438631, title: "Dune", runtime: 155, genres: [{ name: "Science Fiction" }] }),
      ),
    );

    const result = await getTitleDetail({ mediaType: "movie", tmdbId: 438631 });

    expect(result.title?.externalIds).toEqual({ tvdbId: 4242 });
  });

  it("keeps a cached trailer list when a later payload omits videos", async () => {
    saveTmdbCredential(V3_KEY);
    writeTitle(
      {
        ...cardPayload,
        runtimeMinutes: 155,
        genres: ["Science Fiction"],
        trailers: [{ key: "JfVOs4VSpmA", name: "Official Trailer", type: "Trailer" }],
      },
      new Date(Date.now() - SHELF_TTL_MS - 60_000),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({ id: 438631, title: "Dune", runtime: 155, genres: [{ name: "Science Fiction" }] }),
      ),
    );

    const result = await getTitleDetail({ mediaType: "movie", tmdbId: 438631 });

    // Absent `videos` means the payload had nothing newer to say. An empty
    // `results` array is the other case: a definitive "none", tested below.
    expect(result.title?.trailers).toEqual([
      { key: "JfVOs4VSpmA", name: "Official Trailer", type: "Trailer" },
    ]);
  });

  it("calls a 404 with nothing cached a missing title", async () => {
    saveTmdbCredential(V3_KEY);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({}, 404)));

    const result = await getTitleDetail({ mediaType: "movie", tmdbId: 999999999 });

    expect(result.state).toBe("notfound");
    expect(result.title).toBeNull();
  });

  it("distinguishes an unconfigured install from a missing title", async () => {
    const result = await getTitleDetail({ mediaType: "tv", tmdbId: 84773 });
    expect(result.state).toBe("unconfigured");
    expect(result.title).toBeNull();
  });
});

describe("the detail parser", () => {
  it("drops a malformed field instead of throwing", () => {
    const detail = parseTitleDetail(
      { id: "not a number", runtime: "long", genres: [{}, null], credits: { cast: [{}, { name: "Real" }] } },
      "movie",
      1,
    );

    // An invalid number becomes `null`, not a guess: the merge rule treats null
    // as "nothing newer to say" and keeps the field the card already had.
    expect(detail.runtimeMinutes).toBeNull();
    expect(detail.genres).toEqual([]);
    expect(detail.title).toBeUndefined();
    expect(detail.cast).toEqual([{ name: "Real", character: null, profilePath: null }]);
  });

  it("keeps only embeddable trailer-ish YouTube videos", () => {
    const detail = parseTitleDetail(
      {
        videos: {
          results: [
            { key: "JfVOs4VSpmA", name: "Official Trailer", site: "YouTube", type: "Trailer" },
            { key: "bad", name: "Malformed key", site: "YouTube", type: "Trailer" },
            { key: "aaaaaaaaaaa", name: "Vimeo trailer", site: "Vimeo", type: "Trailer" },
            { key: "bbbbbbbbbbb", name: "Featurette", site: "YouTube", type: "Featurette" },
            { key: "ccccccccccc", site: "YouTube", type: "Teaser" },
          ],
        },
      },
      "movie",
      1,
    );

    // A foreign site, an id that is not eleven YouTube characters, and a type
    // that is not a trailer are all dropped. A missing name falls back to the
    // type rather than inventing a title.
    expect(detail.trailers).toEqual([
      { key: "JfVOs4VSpmA", name: "Official Trailer", type: "Trailer" },
      { key: "ccccccccccc", name: "Teaser", type: "Teaser" },
    ]);
  });

  it("orders official first, then type, then resolution, and caps at three", () => {
    const detail = parseTitleDetail(
      {
        videos: {
          results: [
            { key: "clip2160aaa", name: "Clip", site: "YouTube", type: "Clip", official: true, size: 2160 },
            { key: "teaser1080a", name: "Teaser", site: "YouTube", type: "Teaser", official: true, size: 1080 },
            { key: "unofficial1", name: "Fan trailer", site: "YouTube", type: "Trailer", official: false, size: 2160 },
            { key: "trailer720a", name: "Trailer 720", site: "YouTube", type: "Trailer", official: true, size: 720 },
            { key: "trailer1080", name: "Trailer 1080", site: "YouTube", type: "Trailer", official: true, size: 1080 },
          ],
        },
      },
      "movie",
      1,
    );

    // The unofficial trailer loses to every official video, including a teaser;
    // the two official trailers sort by size; the fourth playable video is cut.
    expect(detail.trailers?.map((video) => video.key)).toEqual(["trailer1080", "trailer720a", "teaser1080a"]);
  });

  it("tells an absent video list from an empty one", () => {
    expect(parseTitleDetail({}, "movie", 1).trailers).toBeUndefined();
    expect(parseTitleDetail({ videos: {} }, "movie", 1).trailers).toBeUndefined();
    expect(parseTitleDetail({ videos: { results: [] } }, "movie", 1).trailers).toEqual([]);
  });

  it("keeps series fields off a film and vice versa", () => {
    const film = parseTitleDetail({ runtime: 100, number_of_seasons: 3 }, "movie", 1);
    expect(film.runtimeMinutes).toBe(100);
    expect(film.seasonCount).toBeUndefined();

    const series = parseTitleDetail({ runtime: 50, number_of_seasons: 3 }, "tv", 2);
    expect(series.seasonCount).toBe(3);
    expect(series.runtimeMinutes).toBeUndefined();
  });

  it("raises a typed error a page can branch on", () => {
    const error = new TmdbRequestError(404);
    expect(error.status).toBe(404);
    expect(error.name).toBe("TmdbRequestError");
  });
});

/**
 * The title page's three discovery rails.
 *
 * Each is an ordinary cached row. The claims worth testing are which id a rail
 * builds, what a person's combined credits become under each lens, and that the
 * page you are already on never appears in its own recommendation list.
 */
describe("title rails", () => {
  const creditBody = {
    cast: [
      {
        id: 634649,
        media_type: "movie",
        title: "Spider-Man: No Way Home",
        release_date: "2021-12-15",
        poster_path: "/spider.jpg",
        popularity: 90,
      },
      {
        id: 284053,
        media_type: "movie",
        title: "Thor: Ragnarok",
        release_date: "2017-11-03",
        poster_path: "/thor.jpg",
        popularity: 30,
      },
      // The same title twice, as a double role can be: one card, not two.
      {
        id: 284053,
        media_type: "movie",
        title: "Thor: Ragnarok",
        release_date: "2017-11-03",
        poster_path: "/thor.jpg",
        popularity: 29,
      },
    ],
    crew: [
      {
        id: 634649,
        media_type: "movie",
        title: "Spider-Man: No Way Home",
        release_date: "2021-12-15",
        poster_path: "/spider.jpg",
        job: "Director",
        popularity: 90,
      },
      {
        id: 566525,
        media_type: "movie",
        title: "Shang-Chi and the Legend of the Ten Rings",
        release_date: "2021-09-01",
        poster_path: "/shang.jpg",
        job: "Director",
        popularity: 40,
      },
      {
        id: 998877,
        media_type: "movie",
        title: "Produced By",
        release_date: "2020-01-01",
        poster_path: "/producer.jpg",
        job: "Producer",
        popularity: 99,
      },
    ],
  };

  it("builds a similar row and a person row from the page's title", () => {
    expect(rowSpecFor(similarRowId("movie", 634649))).toMatchObject({
      path: "/movie/634649/recommendations",
      fallbackPath: "/movie/634649/similar",
      mediaType: "movie",
      limit: 12,
    });
    expect(rowSpecFor(personRowId(1136406, "cast"))).toMatchObject({
      path: "/person/1136406/combined_credits",
      select: "cast",
    });
    expect(() => rowSpecFor("person:0:cast" as RowId)).toThrow(/Unknown metadata row/);
  });

  it("uses recommendations first and falls back to similar only when empty", async () => {
    const recFetch = vi.fn(async (input: URL | RequestInfo) => {
      const path = new URL(input.toString()).pathname;
      if (path.endsWith("/recommendations")) {
        return jsonResponse({
          results: [{ ...listBody.results[0], id: 101, title: "Recommended Pick" }],
        });
      }
      return jsonResponse({
        results: [{ ...listBody.results[0], id: 202, title: "Similar Pick" }],
      });
    });

    const fromRecs = await fetchRow(
      { value: V3_KEY, kind: "key", source: "settings" },
      similarRowId("movie", 634649),
      recFetch,
    );
    expect(fromRecs.map((title) => title.title)).toEqual(["Recommended Pick"]);
    expect(recFetch).toHaveBeenCalledTimes(1);

    const fallbackFetch = vi.fn(async (input: URL | RequestInfo) => {
      const path = new URL(input.toString()).pathname;
      if (path.endsWith("/recommendations")) return jsonResponse({ results: [] });
      if (path.endsWith("/similar")) {
        return jsonResponse({
          results: [{ ...listBody.results[0], id: 202, title: "Similar Fallback" }],
        });
      }
      return jsonResponse({}, 404);
    });

    const fromFallback = await fetchRow(
      { value: V3_KEY, kind: "key", source: "settings" },
      similarRowId("movie", 634649),
      fallbackFetch,
    );
    expect(fromFallback.map((title) => title.title)).toEqual(["Similar Fallback"]);
    expect(fallbackFetch).toHaveBeenCalledTimes(2);

    const errorFetch = vi.fn().mockResolvedValue(new Response("", { status: 500 }));
    await expect(
      fetchRow(
        { value: V3_KEY, kind: "key", source: "settings" },
        similarRowId("movie", 634649),
        errorFetch,
      ),
    ).rejects.toBeInstanceOf(TmdbRequestError);
    expect(errorFetch).toHaveBeenCalledTimes(1);
  });

  it("filters talk, news, reality, soap, documentary and self/guest cast credits and ranks by popularity and votes", async () => {
    const noisyCredits = {
      cast: [
        { id: 1, media_type: "tv", name: "Late Night Talk", genre_ids: [10767], character: "Self - Guest", popularity: 900, vote_count: 500 },
        { id: 2, media_type: "tv", name: "Morning News", genre_ids: [10763], character: "Self", popularity: 800, vote_count: 400 },
        { id: 3, media_type: "tv", name: "Reality House", genre_ids: [10764], character: "Host", popularity: 700, vote_count: 300 },
        { id: 4, media_type: "tv", name: "Daily Soap", genre_ids: [10766], character: "Dr. Bob", popularity: 600, vote_count: 200 },
        { id: 5, media_type: "movie", name: "Making Of Doc", title: "Making Of Doc", genre_ids: [99], character: "Himself", popularity: 500, vote_count: 100 },
        { id: 6, media_type: "tv", name: "Unnamed Guest Show", genre_ids: [35], character: "", episode_count: 1, popularity: 400, vote_count: 50 },
        { id: 7, media_type: "tv", name: "Award Special", genre_ids: [35], character: "Herself (archive footage)", episode_count: 1, popularity: 350, vote_count: 50 },
        { id: 8, media_type: "movie", title: "Obscure Indie", genre_ids: [18], character: "Hostage", popularity: 95, vote_count: 5 },
        { id: 9, media_type: "movie", title: "Iconic Film", genre_ids: [28], character: "Ghost", popularity: 80, vote_count: 25000 },
        { id: 10, media_type: "movie", title: "Self-Made Story", genre_ids: [18], character: "Self-Made Man", popularity: 60, vote_count: 1000 },
      ],
    };

    const titles = await fetchRow(
      { value: V3_KEY, kind: "key", source: "settings" },
      personRowId(3223, "cast"),
      vi.fn().mockResolvedValue(jsonResponse(noisyCredits)),
    );

    expect(titles.map((title) => title.title)).toEqual([
      "Iconic Film",
      "Self-Made Story",
      "Obscure Indie",
    ]);
  });

  it("drops soaps, talk, news and reality shows from series-on-air and prefers higher popularity and votes", async () => {
    const airing = {
      results: [
        { id: 10, name: "1990s Daily Soap", genre_ids: [10766], popularity: 500, vote_count: 200 },
        { id: 11, name: "Late Talk Show", genre_ids: [10767], popularity: 450, vote_count: 150 },
        { id: 12, name: "Evening News", genre_ids: [10763], popularity: 400, vote_count: 100 },
        { id: 13, name: "Dating Reality", genre_ids: [10764], popularity: 350, vote_count: 100 },
        { id: 14, name: "Small New Drama", genre_ids: [18], popularity: 90, vote_count: 3 },
        { id: 15, name: "Flagship Drama", genre_ids: [18, 10765], popularity: 85, vote_count: 12000 },
      ],
    };

    const titles = await fetchRow(
      { value: V3_KEY, kind: "key", source: "settings" },
      "series-on-air",
      vi.fn().mockResolvedValue(jsonResponse(airing)),
    );

    expect(titles.map((title) => title.title)).toEqual([
      "Flagship Drama",
      "Small New Drama",
    ]);
  });

  it("keeps cast credits in popularity order and drops a duplicate title", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(creditBody));

    const titles = await fetchRow(
      { value: V3_KEY, kind: "key", source: "settings" },
      personRowId(1136406, "cast"),
      fetchMock,
    );

    expect(titles.map((title) => title.title)).toEqual([
      "Spider-Man: No Way Home",
      "Thor: Ragnarok",
    ]);
  });

  it("keeps directing and creating crew, and nothing else", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(creditBody));

    const titles = await fetchRow(
      { value: V3_KEY, kind: "key", source: "settings" },
      personRowId(1168051, "crew"),
      fetchMock,
    );

    // The Producer entry is filtered before it reaches a card.
    expect(titles.map((title) => title.title)).toEqual([
      "Spider-Man: No Way Home",
      "Shang-Chi and the Legend of the Ten Rings",
    ]);
  });

  it("parses the ids and people the rails are built from", () => {
    const film = parseTitleDetail(
      {
        credits: {
          cast: [{ id: 1136406, name: "Tom Holland", character: "Peter Parker" }],
          crew: [
            { id: 1168051, name: "Jon Watts", job: "Producer", department: "Production" },
            { id: 1168051, name: "Jon Watts", job: "Director", department: "Directing" },
          ],
        },
      },
      "movie",
      634649,
    );
    expect(film.cast?.[0]).toMatchObject({ id: 1136406, name: "Tom Holland" });
    expect(film.director).toEqual({ id: 1168051, name: "Jon Watts" });

    const series = parseTitleDetail(
      {
        created_by: [
          { id: 1573670, name: "Dallas Jenkins" },
          { id: 1573671, name: "Another Creator" },
        ],
      },
      "tv",
      85077,
    );
    expect(series.creators).toEqual([
      { id: 1573670, name: "Dallas Jenkins" },
      { id: 1573671, name: "Another Creator" },
    ]);
    expect(series).not.toHaveProperty("director");
  });

  it("resolves the three rails, labels the people, and drops the current title", async () => {
    saveTmdbCredential(V3_KEY);
    const self: ShelfTitle = { ...cardPayload, tmdbId: 634649, title: "Spider-Man: No Way Home" };
    writeRowSnapshot(
      similarRowId("movie", 634649),
      [self, { ...cardPayload, tmdbId: 284053, title: "Thor: Ragnarok" }],
      new Date(),
    );
    writeRowSnapshot(
      personRowId(1136406, "cast"),
      [self, { ...cardPayload, tmdbId: 580489, title: "Venom" }],
      new Date(),
    );
    writeRowSnapshot(
      personRowId(1168051, "crew"),
      [self, { ...cardPayload, tmdbId: 566525, title: "Shang-Chi" }],
      new Date(),
    );

    const rails = await getTitleRails({
      ...self,
      overview: "Spider-Man.",
      posterPath: "/spider.jpg",
      backdropPath: null,
      year: 2021,
      voteAverage: 8,
      cast: [{ id: 1136406, name: "Tom Holland", character: "Peter Parker" }],
      director: { id: 1168051, name: "Jon Watts" },
    });

    expect(rails.map((rail) => rail.label)).toEqual([
      "More like this",
      "More with Tom Holland",
      "More from Jon Watts",
    ]);
    expect(rails.map((rail) => rail.titles.map((title) => title.title))).toEqual([
      ["Thor: Ragnarok"],
      ["Venom"],
      ["Shang-Chi"],
    ]);
  });

  it("uses the creator for a series and omits a rail it cannot build", async () => {
    saveTmdbCredential(V3_KEY);
    const series: ShelfTitle = {
      tmdbId: 85077,
      mediaType: "tv",
      title: "The Chosen",
      overview: "",
      posterPath: "/chosen.jpg",
      backdropPath: null,
      year: 2019,
      voteAverage: null,
      cast: [{ id: 1573670, name: "Jonathan Roumie", character: "Jesus" }],
      creators: [{ id: 1573671, name: "Dallas Jenkins" }],
    };
    writeRowSnapshot(similarRowId("tv", 85077), [], new Date());
    // An empty snapshot is not fresh; the row asks upstream and the answer is
    // empty too, so the rail is dropped rather than drawn with a heading.
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ results: [] })));
    writeRowSnapshot(
      personRowId(1573670, "cast"),
      [{ ...cardPayload, mediaType: "tv", tmdbId: 37854, title: "One Piece" }],
      new Date(),
    );
    writeRowSnapshot(
      personRowId(1573671, "crew"),
      [{ ...cardPayload, mediaType: "tv", tmdbId: 84773, title: "Rings of Power" }],
      new Date(),
    );

    const rails = await getTitleRails(series);

    // The empty similar row is dropped; the other two stay and the series
    // follows its creator, not a per-episode director.
    expect(rails.map((rail) => rail.label)).toEqual([
      "More with Jonathan Roumie",
      "More from Dallas Jenkins",
    ]);
  });
});

/**
 * The season half of the seam.
 *
 * Two payloads, two cache rows, two failure modes: the title's season list is
 * free and must merge like every other detail field, while an episode list is
 * one call per season and must never be emptied by an outage. The tests are
 * split the same way the data is.
 */
describe("seasons", () => {
  const cachedSeason: SeasonDetail = {
    seasonNumber: 1,
    name: "Season 1",
    overview: null,
    episodes: [{ number: 1, name: "Pilot", airDate: "2019-04-21", runtimeMinutes: 54 }],
  };

  it("maps the season list, sorts Specials last and drops a bad number", () => {
    const detail = parseTitleDetail(
      {
        seasons: [
          { season_number: 2, name: "Season 2", episode_count: 8, air_date: "2020-05-10" },
          { season_number: 0, name: "Specials", episode_count: 3, air_date: "2018-12-24" },
          { season_number: "x", name: "Bad", episode_count: 1 },
          { season_number: 1, episode_count: 8, air_date: "2019-04-21" },
        ],
      },
      "tv",
      85077,
    );

    // Season 0 is reference, not season one; the unnamed season keeps TMDB's
    // numbering rather than inventing a name.
    expect(detail.seasons).toEqual([
      { number: 1, name: "Season 1", episodeCount: 8, airYear: 2019, posterPath: null },
      { number: 2, name: "Season 2", episodeCount: 8, airYear: 2020, posterPath: null },
      { number: 0, name: "Specials", episodeCount: 3, airYear: 2018, posterPath: null },
    ]);
  });

  it("keeps a season's own poster path, and rejects one that is not a path", () => {
    const detail = parseTitleDetail(
      {
        seasons: [
          { season_number: 1, episode_count: 8, poster_path: "/z5aVnxOQzrLhP2QXd605vVMDWlD.jpg" },
          { season_number: 2, episode_count: 8, poster_path: "https://elsewhere.test/p.jpg" },
        ],
      },
      "tv",
      85077,
    );

    expect(detail.seasons?.[0]?.posterPath).toBe("/z5aVnxOQzrLhP2QXd605vVMDWlD.jpg");
    expect(detail.seasons?.[1]?.posterPath).toBeNull();
  });

  it("keeps every season of a long-running series", () => {
    const seasons = Array.from({ length: 21 }, (_, index) => ({
      season_number: index + 1,
      name: `Season ${index + 1}`,
      episode_count: 10,
    }));

    // No cap: a twenty-season show is a list, not an error state.
    expect(parseTitleDetail({ seasons }, "tv", 1).seasons).toHaveLength(21);
  });

  it("tells an absent season list from an empty one, and keeps it off a film", () => {
    expect(parseTitleDetail({}, "tv", 1).seasons).toBeUndefined();
    expect(parseTitleDetail({ seasons: {} }, "tv", 1).seasons).toBeUndefined();
    expect(parseTitleDetail({ seasons: [] }, "tv", 1).seasons).toEqual([]);
    expect(parseTitleDetail({ seasons: [{ season_number: 1 }] }, "movie", 1).seasons).toBeUndefined();
  });

  it("lets an empty list clear a stored one while an absent one keeps it", () => {
    const base: ShelfTitle = {
      ...cardPayload,
      seasons: [{ number: 1, name: "Season 1", episodeCount: 8, airYear: 2019 }],
    };
    const identity = { tmdbId: 438631, mediaType: "movie" as const };

    expect(mergeTitlePayload(base, { seasons: [] }, identity).seasons).toEqual([]);
    expect(mergeTitlePayload(base, {}, identity).seasons).toEqual(base.seasons);
  });

  it("does not treat seasons as the detail payload", async () => {
    saveTmdbCredential(V3_KEY);
    // Seasons, and nothing else a detail page needs: `seasons` must not make
    // this look enriched, or every cached series would stay stuck as a card.
    writeTitle(
      {
        ...cardPayload,
        mediaType: "tv",
        tmdbId: 85077,
        seasons: [{ number: 1, name: "Season 1", episodeCount: 8, airYear: 2019 }],
      },
      new Date(),
    );

    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ id: 85077, name: "The Chosen", number_of_seasons: 5 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await getTitleDetail({ mediaType: "tv", tmdbId: 85077 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.state).toBe("fresh");
    // The new payload had no seasons, so the stored list survived the merge.
    expect(result.title?.seasons).toEqual([
      { number: 1, name: "Season 1", episodeCount: 8, airYear: 2019 },
    ]);
  });

  it("parses and orders episodes, and drops a malformed date", () => {
    const season = parseSeasonDetail(
      {
        name: "Season 1",
        overview: "A carpenter in Galilee.",
        poster_path: "/z5aVnxOQzrLhP2QXd605vVMDWlD.jpg",
        air_date: "2019-04-21",
        episodes: [
          {
            episode_number: 2,
            name: "Second",
            air_date: "2019-04-28",
            runtime: 48,
            still_path: "/4eSOVXHLoBRukvkedJn4gb83FCO.jpg",
            overview: "A second episode.",
          },
          { episode_number: 1, name: "First", air_date: "not-a-date", runtime: 54 },
          { episode_number: "x", name: "Bad" },
          { episode_number: 3, air_date: "2019-05-05" },
        ],
      },
      1,
    );

    expect(season).toEqual({
      seasonNumber: 1,
      name: "Season 1",
      overview: "A carpenter in Galilee.",
      posterPath: "/z5aVnxOQzrLhP2QXd605vVMDWlD.jpg",
      airDate: "2019-04-21",
      episodes: [
        {
          number: 1,
          name: "First",
          airDate: null,
          runtimeMinutes: 54,
          stillPath: null,
          overview: null,
        },
        {
          number: 2,
          name: "Second",
          airDate: "2019-04-28",
          runtimeMinutes: 48,
          stillPath: "/4eSOVXHLoBRukvkedJn4gb83FCO.jpg",
          overview: "A second episode.",
        },
        {
          number: 3,
          name: "Episode 3",
          airDate: "2019-05-05",
          runtimeMinutes: null,
          stillPath: null,
          overview: null,
        },
      ],
    });
  });

  it("treats a non-array episode list as empty and falls back on the name", () => {
    expect(parseSeasonDetail({ name: "Specials", episodes: {} }, 0)).toEqual({
      seasonNumber: 0,
      name: "Specials",
      overview: null,
      posterPath: null,
      airDate: null,
      episodes: [],
    });
    expect(parseSeasonDetail({}, 3).name).toBe("Season 3");
  });

  it("requests one season by id, with the same credential shape as the title call", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ episodes: [] }));

    await fetchSeason(
      { value: V3_KEY, kind: "key", source: "settings" },
      { tmdbId: 85077, seasonNumber: 3 },
      fetchMock,
    );

    const [url] = fetchMock.mock.calls[0] as [URL];
    expect(new URL(url.toString()).pathname.endsWith("/tv/85077/season/3")).toBe(true);
    expect(url.searchParams.get("api_key")).toBe(V3_KEY);
    // A season read asks for nothing else: no append_to_response, no call per
    // season on the title page.
    expect(url.searchParams.get("append_to_response")).toBeNull();
  });

  it("sends a bearer token as a header on a season read too", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ episodes: [] }));

    await fetchSeason(
      { value: V4_TOKEN, kind: "bearer", source: "settings" },
      { tmdbId: 85077, seasonNumber: 3 },
      fetchMock,
    );

    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${V4_TOKEN}`);
    expect(url.searchParams.get("api_key")).toBeNull();
  });

  it("treats an invalid cached season as a miss, never a render", () => {
    getDb()
      .insert(seasonCache)
      .values({
        tmdbId: 85077,
        mediaType: "tv",
        seasonNumber: 1,
        payload: JSON.stringify({ seasonNumber: 1 }),
        fetchedAt: new Date(),
      })
      .run();

    expect(readSeason(85077, 1)).toBeNull();
  });

  it("leaves a cached season alone when a refresh throws", async () => {
    saveTmdbCredential(V3_KEY);
    writeSeason(85077, cachedSeason, new Date(Date.now() - SEASON_TTL_MS - 60_000));
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));

    const result = await getSeason({ tmdbId: 85077, seasonNumber: 1 });

    expect(result.state).toBe("stale");
    expect(result.season?.episodes).toHaveLength(1);
    expect(readSeason(85077, 1)?.season).toEqual(cachedSeason);
  });

  it("writes a confirmed empty season, so it is not refetched forever", async () => {
    saveTmdbCredential(V3_KEY);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ name: "Specials", episodes: [] })));

    const result = await getSeason({ tmdbId: 85077, seasonNumber: 0 });

    expect(result.state).toBe("fresh");
    expect(result.season?.episodes).toEqual([]);
    // A success with no episodes is a definitive answer, not a miss: writing it
    // is what stops an unaired season from costing a call on every visit.
    expect(readSeason(85077, 0)?.season.episodes).toEqual([]);
  });

  it("refetches an expired season and replaces it wholesale", async () => {
    saveTmdbCredential(V3_KEY);
    writeSeason(85077, cachedSeason, new Date(Date.now() - SEASON_TTL_MS - 60_000));
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        name: "Season 1",
        episodes: [{ episode_number: 1, name: "Renamed", air_date: "2019-04-21", runtime: 54 }],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await getSeason({ tmdbId: 85077, seasonNumber: 1 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.state).toBe("fresh");
    expect(result.season?.episodes.map((episode) => episode.name)).toEqual(["Renamed"]);
  });

  /**
   * A synopsis can arrive after an episode airs. The predicate is date-based on
   * purpose, and the throttle is the half that makes it safe when the refetch
   * itself fails: the failure writes nothing, so the predicate stays true.
   */
  it("rechecks a synopsis that could have arrived after air, then throttles", async () => {
    saveTmdbCredential(V3_KEY);
    const aired: SeasonDetail = {
      seasonNumber: 1,
      name: "Season 1",
      overview: null,
      episodes: [{ number: 1, name: "Pilot", airDate: "2026-01-02", runtimeMinutes: 54 }],
    };
    writeSeason(85077, aired, new Date("2026-01-01T22:00:00Z"));
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    vi.stubGlobal("fetch", fetchMock);

    const now = new Date("2026-01-02T01:00:00Z").getTime();
    const first = await getSeason({ tmdbId: 85077, seasonNumber: 1, now });

    // Three hours old, so inside the 6 h TTL; the predicate forces the one call.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first.state).toBe("stale");

    // The failure wrote nothing, so the predicate is still true. The throttle
    // is what stops a second visit paying for another full season call.
    await getSeason({ tmdbId: 85077, seasonNumber: 1, now: now + 60_000 });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Bounded, not permanent: after the window it tries again.
    await getSeason({
      tmdbId: 85077,
      seasonNumber: 1,
      now: now + SYNOPSIS_RECHECK_MS + 1,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not chase a synopsis for a payload fetched after the air date", async () => {
    saveTmdbCredential(V3_KEY);
    const aired: SeasonDetail = {
      seasonNumber: 1,
      name: "Season 1",
      overview: null,
      episodes: [{ number: 1, name: "Pilot", airDate: "2026-01-02", runtimeMinutes: 54 }],
    };
    writeSeason(85077, aired, new Date("2026-01-03T00:30:00Z"));
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await getSeason({
      tmdbId: 85077,
      seasonNumber: 1,
      now: new Date("2026-01-03T01:00:00Z").getTime(),
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.state).toBe("fresh");
  });

  it("states the predicate: aired, missing, and fetched before the air date", () => {
    const season: SeasonDetail = {
      seasonNumber: 1,
      name: "Season 1",
      overview: null,
      episodes: [
        { number: 1, name: "No synopsis", airDate: "2026-01-02", runtimeMinutes: 50 },
        { number: 2, name: "Has one", airDate: "2026-01-02", runtimeMinutes: 50, overview: "There it is." },
        { number: 3, name: "Unaired", airDate: "2026-02-02", runtimeMinutes: null },
        { number: 4, name: "No date", airDate: null, runtimeMinutes: null },
      ],
    };

    expect(needsSynopsisRecheck(season, new Date("2026-01-01T12:00:00Z"), "2026-01-02")).toBe(true);
    expect(needsSynopsisRecheck(season, new Date("2026-01-02T12:00:00Z"), "2026-01-02")).toBe(false);
    expect(needsSynopsisRecheck(season, new Date("2026-01-01T12:00:00Z"), "2026-01-01")).toBe(false);
    expect(
      needsSynopsisRecheck(
        {
          ...season,
          episodes: [
            { number: 2, name: "Has one", airDate: "2026-01-02", runtimeMinutes: 50, overview: "There it is." },
          ],
        },
        new Date("2026-01-01T12:00:00Z"),
        "2026-01-02",
      ),
    ).toBe(false);
  });
});

describe("the row synopsis excerpt", () => {
  it("cuts at a word boundary, so the line box never ends mid-word", () => {
    expect(synopsisExcerpt("one two three four five", 14)).toBe("one two three…");
  });

  it("drops a trailing little word instead of ending on it", () => {
    expect(synopsisExcerpt("alpha beta gamma delta the epsilon", 32)).toBe(
      "alpha beta gamma delta…",
    );
  });

  it("leaves a short synopsis alone and folds whitespace", () => {
    expect(synopsisExcerpt("  A short  one.  ")).toBe("A short one.");
  });

  it("has nothing to show for nothing", () => {
    expect(synopsisExcerpt(null)).toBeNull();
    expect(synopsisExcerpt("   ")).toBeNull();
  });

  it("still truncates a single unbroken word rather than overflowing", () => {
    expect(synopsisExcerpt("abcdefghijklmnop", 5)).toBe("abcde…");
  });

  it("strips trailing punctuation before appending the ellipsis", () => {
    expect(synopsisExcerpt("alpha beta gamma delta, epsilon zeta eta theta", 25)).toBe(
      "alpha beta gamma delta…",
    );
    expect(synopsisExcerpt("alpha beta gamma delta — epsilon zeta eta theta", 25)).toBe(
      "alpha beta gamma delta…",
    );
  });
});

/**
 * The first half of the season quota guard: the shape is refused before the
 * metadata seam is touched. The second half - membership in the cached title's
 * own list - is the page's, and the capture drives it end to end.
 */
describe("the season route guard", () => {
  it("accepts only a non-negative integer up to four digits", () => {
    expect(toSeasonNumber("0")).toBe(0);
    expect(toSeasonNumber("1")).toBe(1);
    expect(toSeasonNumber("999")).toBe(999);
    expect(toSeasonNumber("1000")).toBe(1000);
    expect(toSeasonNumber("2024")).toBe(2024);
    expect(toSeasonNumber("abc")).toBeNull();
    expect(toSeasonNumber("-1")).toBeNull();
    expect(toSeasonNumber("1e3")).toBeNull();
    expect(toSeasonNumber("10000")).toBeNull();
    expect(toSeasonNumber("")).toBeNull();
  });
});

/**
 * Lane 1 added two log lines - one for a failed search, one for a failed detail
 * read. A v3 key travels in the query string, so a logged request URL would leak
 * the credential; the query is the user's own text and does not belong in a log
 * either. `settings.test.ts` proves the shelf's line; these are the new ones.
 */
describe("the new log lines", () => {
  it("never carry the query or the key", async () => {
    const written: string[] = [];
    const originalWrite = process.stderr.write;
    process.stderr.write = ((chunk: unknown) => {
      written.push(String(chunk));
      return true;
    }) as typeof process.stderr.write;

    try {
      saveTmdbCredential(V3_KEY);
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));

      const search = await searchTitles({ query: "dune" });
      expect(search.state).toBe("error");

      const detail = await getTitleDetail({ mediaType: "movie", tmdbId: 438631 });
      expect(detail.state).toBe("error");
    } finally {
      vi.unstubAllGlobals();
      process.stderr.write = originalWrite;
    }

    const log = written.join("");
    expect(log).toContain("TMDB search failed");
    expect(log).toContain("TMDB title fetch failed");
    expect(log).not.toContain("dune");
    expect(log).not.toContain(V3_KEY);
  });
});

describe("cache, dedupe and transport hardening", () => {
  it("preserves cached detail fields when writeRowSnapshot writes a list-only payload", async () => {
    const detailFetchedAt = new Date(Date.now() - 60_000);
    writeTitle(
      {
        ...cardPayload,
        tagline: "Beyond fear, destiny awaits.",
        runtimeMinutes: 155,
        status: "Released",
        genres: ["Science Fiction"],
        genreIds: [878],
        cast: [{ id: 1190668, name: "Timothée Chalamet", character: "Paul" }],
        director: { id: 137427, name: "Denis Villeneuve" },
        trailers: [{ key: "JfVOs4VSpmA", name: "Official Trailer", type: "Trailer" }],
        externalIds: { tvdbId: 4242 },
      },
      detailFetchedAt,
    );

    // List refresh writes a card-only payload for the same title.
    writeRowSnapshot("trending-week", [{ ...cardPayload, voteAverage: 8.5, genreIds: [12, 878] }], new Date());

    saveTmdbCredential(V3_KEY);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const detail = await getTitleDetail({ mediaType: "movie", tmdbId: 438631 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(detail.state).toBe("fresh");
    expect(detail.title).toMatchObject({
      voteAverage: 8.5,
      tagline: "Beyond fear, destiny awaits.",
      runtimeMinutes: 155,
      genres: ["Science Fiction"],
      genreIds: [878],
      director: { id: 137427, name: "Denis Villeneuve" },
      externalIds: { tvdbId: 4242 },
    });
    expect(detail.title?.trailers).toHaveLength(1);
  });

  it("deduplicates trailers by key, episodes by number, and drops episode 0", () => {
    const detail = parseTitleDetail(
      {
        videos: {
          results: [
            { key: "trailer1080", name: "Dup Unofficial", site: "YouTube", type: "Trailer", official: false, size: 720 },
            { key: "trailer1080", name: "Official Trailer", site: "YouTube", type: "Trailer", official: true, size: 1080 },
            { key: "teaser1080a", name: "Official Teaser", site: "YouTube", type: "Teaser", official: true, size: 1080 },
          ],
        },
        seasons: [
          { season_number: 1, name: "Season 1", episode_count: 8 },
          { season_number: 1, name: "Duplicate Season 1", episode_count: 8 },
        ],
      },
      "tv",
      10,
    );

    expect(detail.trailers).toEqual([
      { key: "trailer1080", name: "Official Trailer", type: "Trailer" },
      { key: "teaser1080a", name: "Official Teaser", type: "Teaser" },
    ]);
    expect(detail.seasons).toHaveLength(1);

    const season = parseSeasonDetail(
      {
        name: "Season 1",
        episodes: [
          { episode_number: 0, name: "Zero Special" },
          { episode_number: 1, name: "Pilot" },
          { episode_number: 1, name: "Pilot Duplicate" },
          { episode_number: 2, name: "Second" },
        ],
      },
      1,
    );
    expect(season.episodes.map((ep) => ep.number)).toEqual([1, 2]);
  });

  it("caches confirmed empty rows when allowEmpty is true and deduplicates concurrent cold fetches", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = vi.fn(async () => jsonResponse({ results: [] }));
    vi.stubGlobal("fetch", fetchMock);

    const [a, b] = await Promise.all([
      getBrowseSections({ genre: "western", sort: "upcoming" }),
      getBrowseSections({ genre: "western", sort: "upcoming" }),
    ]);

    expect(a.every((s) => s.state === "fresh" && s.titles.length === 0)).toBe(true);
    expect(b.every((s) => s.state === "fresh" && s.titles.length === 0)).toBe(true);
    // Two rails (movie + tv upcoming), deduplicated across the two concurrent calls.
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Subsequent call is served from the cached empty snapshot with zero fetches.
    await getBrowseSections({ genre: "western", sort: "upcoming" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("deduplicates title rails across sibling rails in draw order", async () => {
    saveTmdbCredential(V3_KEY);
    const self: ShelfTitle = { ...cardPayload, tmdbId: 634649, title: "Spider-Man" };
    const shared: ShelfTitle = { ...cardPayload, tmdbId: 284053, title: "Thor: Ragnarok" };
    const unique: ShelfTitle = { ...cardPayload, tmdbId: 580489, title: "Venom" };

    writeRowSnapshot(similarRowId("movie", 634649), [shared], new Date());
    writeRowSnapshot(personRowId(1136406, "cast"), [shared, unique], new Date());
    writeRowSnapshot(personRowId(1168051, "crew"), [shared], new Date());

    const rails = await getTitleRails({
      ...self,
      cast: [{ id: 1136406, name: "Tom Holland", character: "Peter" }],
      director: { id: 1168051, name: "Jon Watts" },
    });

    expect(rails.map((r) => r.id)).toEqual(["similar", "filmography"]);
    expect(rails[0]?.titles.map((t) => t.title)).toEqual(["Thor: Ragnarok"]);
    expect(rails[1]?.titles.map((t) => t.title)).toEqual(["Venom"]);
  });

  it("sets href on season-preview and deduplicates its titles against fixed rails", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = vi.fn(async (input: URL) => {
      const url = new URL(input.toString());
      if (url.pathname.includes("/discover/movie")) {
        return jsonResponse({
          results: [
            listBody.results[0], // id 438631 — already in trending!
            { ...listBody.results[0], id: 9001, title: "Christmas Exclusive" },
          ],
        });
      }
      if (url.pathname.includes("/trending/all/week")) return jsonResponse(listBody);
      if (url.pathname.includes("/movie/upcoming")) return jsonResponse(listBody);
      if (url.pathname.includes("/tv/on_the_air")) return jsonResponse(tvListBody);
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    const sections = await getBrowseSections({
      withSeasonPreview: true,
      now: new Date("2026-12-16T12:00:00Z"),
    });
    const preview = sections.find((s) => s.id === "season-preview");
    expect(preview?.href).toBe("/browse?season=christmas");
    expect(preview?.titles.map((t) => t.title)).toEqual(["Christmas Exclusive"]);
  });

  it("reads TMDB_API_ROOT lazily on each request", async () => {
    const previous = process.env.TMDB_API_ROOT;
    try {
      process.env.TMDB_API_ROOT = "http://127.0.0.1:41234/stub";
      const fetchMock = vi.fn().mockResolvedValue(jsonResponse(searchBody));
      await fetchSearch(
        { value: V3_KEY, kind: "key", source: "settings" },
        { query: "dune", page: 1 },
        fetchMock,
      );
      const [url] = fetchMock.mock.calls[0] as [URL];
      expect(url.toString()).toContain("http://127.0.0.1:41234/stub/search/multi");
    } finally {
      if (previous === undefined) delete process.env.TMDB_API_ROOT;
      else process.env.TMDB_API_ROOT = previous;
    }
  });
});