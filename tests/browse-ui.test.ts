import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { getDb } from "@/server/db";
import { appSetting, mediaCache, seasonCache, shelf } from "@/server/db/schema";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => "/browse",
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/server/auth/session", async () => {
  const actual = await vi.importActual<typeof import("@/server/auth/session")>(
    "@/server/auth/session",
  );
  return { ...actual, getSessionUser: vi.fn() };
});

import { getSessionUser } from "@/server/auth/session";
import { GenreFilter } from "@/components/browse/genre-filter";
import { SeasonFilter } from "@/components/browse/season-filter";
import { PosterRails } from "@/components/poster/poster-rails";
import { SeasonList } from "@/components/title/season-list";
import { TitleRails } from "@/components/title/title-rails";
import { SearchResults } from "@/app/(app)/browse/search-results";
import SeasonPage, { generateMetadata as seasonMetadata } from "@/app/(app)/browse/[mediaType]/[tmdbId]/season/[seasonNumber]/page";
import EpisodePage from "@/app/(app)/browse/[mediaType]/[tmdbId]/season/[seasonNumber]/episode/[episodeNumber]/page";
import { genreBySlug } from "@/lib/genres";
import { seasonBySlug } from "@/lib/seasons";
import { writeSeason, writeTitle } from "@/server/metadata/cache";
import { saveTmdbCredential } from "@/server/settings";
import type { ShelfTitle } from "@/server/metadata";

const sessionMock = vi.mocked(getSessionUser);
const USER = { id: "u1", name: "Drax", email: "d@example.test", role: "user" as const };
const V3_KEY = "0123456789abcdef0123456789abcdef";

const sampleTitle: ShelfTitle = {
  tmdbId: 438631,
  mediaType: "movie",
  title: "Dune",
  overview: "Sand.",
  posterPath: "/dune.jpg",
  backdropPath: null,
  year: 2021,
  voteAverage: 8.1,
};

beforeEach(() => {
  const db = getDb();
  db.delete(appSetting).run();
  db.delete(shelf).run();
  db.delete(mediaCache).run();
  db.delete(seasonCache).run();
  delete process.env.TMDB_API_KEY;
  vi.unstubAllGlobals();
  sessionMock.mockResolvedValue(USER);
});

describe("GenreFilter & SeasonFilter", () => {
  it("omits season and sort from genre links and marks All genres inactive when a season is active", () => {
    const html = renderToStaticMarkup(
      createElement(GenreFilter, {
        filter: "films",
        genre: null,
        sort: "upcoming",
        season: "christmas",
      }),
    );

    expect(html).toContain('href="/browse?type=films"');
    expect(html).not.toContain("season=christmas");
    expect(html).not.toContain("sort=upcoming");
    // All genres must not be marked active while browsing a seasonal collection.
    expect(html).not.toMatch(/aria-current="true"[^>]*>All genres/);
  });

  it("shows an All cuts link when sort=upcoming is active on a genre, and opens More genres for non-featured genres", () => {
    const western = genreBySlug("western")!;
    const html = renderToStaticMarkup(
      createElement(GenreFilter, {
        filter: "all",
        genre: western,
        sort: "upcoming",
        season: null,
      }),
    );

    expect(html).toContain("All cuts");
    expect(html).toContain('href="/browse?genre=western"');
    expect(html).toContain("<details open=");
    expect(html).toContain("More genres · Western");
  });

  it("toggles an active SeasonFilter chip off by linking to /browse without season", () => {
    const christmas = seasonBySlug("christmas")!;
    const html = renderToStaticMarkup(
      createElement(SeasonFilter, {
        filter: "films",
        seasons: [christmas],
        current: "christmas",
      }),
    );

    expect(html).toContain("In season:");
    expect(html).toContain('href="/browse?type=films"');
    expect(html).toContain('aria-current="true"');
  });
});

describe("PosterRails & PosterCard", () => {
  it("pairs even counts directly in lg:grid-cols-2 without a shifted lead rail, renders <p> card titles, and shows See all when href is set", () => {
    const sections = [
      { id: "r1", label: "Popular films", titles: [sampleTitle], state: "fresh" as const, href: "/browse?season=christmas" },
      { id: "r2", label: "Popular series", titles: [sampleTitle], state: "fresh" as const },
      { id: "r3", label: "Top rated films", titles: [sampleTitle], state: "fresh" as const },
      { id: "r4", label: "Top rated series", titles: [sampleTitle], state: "fresh" as const },
    ];
    const html = renderToStaticMarkup(
      createElement(PosterRails, { sections, paired: true }),
    );

    expect(html).toContain("lg:grid-cols-2");
    expect(html).not.toContain("md:grid-cols-2");
    expect(html).toContain("min-w-0");
    expect(html).toContain('href="/browse?season=christmas"');
    expect(html).toContain("See all");
    // Card title is a <p>, not an <h2>, so only the 4 rail headings are <h2>.
    expect(html.match(/<h2\b/g)?.length).toBe(4);
  });
});

describe("SeasonList & TitleRails", () => {
  it("shows None on Plex when an indexed show has no owned episodes for a season, and includes episode count in aria-label", () => {
    const html = renderToStaticMarkup(
      createElement(SeasonList, {
        tmdbId: 85077,
        seasons: [
          { number: 1, name: "Season 1", episodeCount: 8, airYear: 2019 },
          { number: 2, name: "Season 2", episodeCount: 8, airYear: 2021 },
        ],
        ownership: new Map([[1, 8]]),
      }),
    );

    expect(html).toContain("On Plex");
    expect(html).toContain("None on Plex");
    expect(html).toContain('aria-label="Season 2, 8 episodes, 2021, None on Plex"');
  });

  it("deduplicates sibling TitleRails in draw order", () => {
    const other: ShelfTitle = { ...sampleTitle, tmdbId: 999, title: "Arrival" };
    const html = renderToStaticMarkup(
      createElement(TitleRails, {
        rails: [
          { id: "similar", label: "More like this", titles: [sampleTitle], state: "fresh" },
          { id: "filmography", label: "More with Cast", titles: [sampleTitle, other], state: "fresh" },
        ],
      }),
    );

    expect(html.match(/href="\/browse\/movie\/438631"/g)?.length).toBe(1);
    expect(html).toContain("Arrival");
  });
});

describe("SearchResults edge states", () => {
  it("gives non-admins a Back to browse exit when TMDB is unconfigured", () => {
    const html = renderToStaticMarkup(
      createElement(SearchResults, {
        search: { query: "dune", page: 1, totalPages: 0, titles: [], state: "unconfigured" },
        isAdmin: false,
      }),
    );

    expect(html).toContain("Back to browse");
    expect(html).toContain('href="/browse"');
  });

  it("shows an out-of-range page notice instead of Nothing matches when page > 1 is empty", () => {
    const html = renderToStaticMarkup(
      createElement(SearchResults, {
        search: { query: "dune", page: 3, totalPages: 2, titles: [], state: "fresh" },
        isAdmin: false,
      }),
    );

    expect(html).toContain("No results on page 3.");
    expect(html).toContain("Back to page 1");
    expect(html).not.toContain("Nothing matches");
  });

  it("filters by type and Hide on Plex, sorts by year, and preserves params in pagination", () => {
    const titles: ShelfTitle[] = [
      { ...sampleTitle, tmdbId: 1, mediaType: "movie", title: "Old Film", year: 1984 },
      { ...sampleTitle, tmdbId: 2, mediaType: "movie", title: "Plex Film", year: 2021 },
      { ...sampleTitle, tmdbId: 3, mediaType: "tv", title: "New Series", year: 2024 },
      { ...sampleTitle, tmdbId: 4, mediaType: "movie", title: "New Film", year: 2025 },
    ];
    const availability = new Map([["movie:2", ["plex" as const]]]);

    const html = renderToStaticMarkup(
      createElement(SearchResults, {
        search: { query: "dune", page: 1, totalPages: 3, titles, state: "fresh" },
        isAdmin: false,
        availability,
        filter: "films",
        sort: "newest",
        hidePlex: true,
      }),
    );

    expect(html).toContain("New Film");
    expect(html).toContain("Old Film");
    expect(html).not.toContain("Plex Film");
    expect(html).not.toContain("New Series");
    expect(html.indexOf("New Film")).toBeLessThan(html.indexOf("Old Film"));
    expect(html).toContain("Showing 2 of 4 on this page");
    expect(html).toContain('href="/browse?q=dune&amp;type=films&amp;sort=newest&amp;hidePlex=1&amp;page=2"');
  });

  it("shows a Clear filters panel when filters hide every result on the page", () => {
    const titles: ShelfTitle[] = [
      { ...sampleTitle, tmdbId: 1, mediaType: "movie", title: "Plex Film", year: 2021 },
    ];
    const availability = new Map([["movie:1", ["plex" as const]]]);

    const html = renderToStaticMarkup(
      createElement(SearchResults, {
        search: { query: "dune", page: 1, totalPages: 2, titles, state: "fresh" },
        isAdmin: false,
        availability,
        hidePlex: true,
      }),
    );

    expect(html).toContain("No matches on this page with the current filters.");
    expect(html).toContain("Clear filters");
    expect(html).toContain('href="/browse?q=dune&amp;hidePlex=1&amp;page=2"');
  });
});

describe("SeasonPage & EpisodePage recovery states", () => {
  it("renders a recovery card instead of 404 when TMDB is unconfigured", async () => {
    const seasonHtml = renderToStaticMarkup(
      await SeasonPage({
        params: Promise.resolve({ mediaType: "tv", tmdbId: "85077", seasonNumber: "1" }),
      }),
    );
    expect(seasonHtml).toContain("TMDB isn’t connected.");

    const episodeHtml = renderToStaticMarkup(
      await EpisodePage({
        params: Promise.resolve({
          mediaType: "tv",
          tmdbId: "85077",
          seasonNumber: "1",
          episodeNumber: "1",
        }),
      }),
    );
    expect(episodeHtml).toContain("TMDB isn’t connected.");
  });

  it("renders a recovery card instead of 404 when title cache is list-only and TMDB errors", async () => {
    saveTmdbCredential(V3_KEY);
    writeTitle({ ...sampleTitle, mediaType: "tv", tmdbId: 85077, title: "The Chosen" }, new Date());
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));

    const seasonHtml = renderToStaticMarkup(
      await SeasonPage({
        params: Promise.resolve({ mediaType: "tv", tmdbId: "85077", seasonNumber: "1" }),
      }),
    );
    expect(seasonHtml).toContain("We couldn’t load this season.");
    expect(seasonHtml).toContain("Try again");
  });

  it("includes series title in SeasonPage generateMetadata and omits empty episode nav on single-episode season", async () => {
    saveTmdbCredential(V3_KEY);
    writeTitle(
      {
        ...sampleTitle,
        mediaType: "tv",
        tmdbId: 85077,
        title: "The Chosen",
        seasonCount: 1,
        seasons: [{ number: 1, name: "Season 1", episodeCount: 1, airYear: 2019 }],
      },
      new Date(),
    );
    writeSeason(
      85077,
      {
        seasonNumber: 1,
        name: "Season 1",
        overview: null,
        episodes: [{ number: 1, name: "Pilot", airDate: "2019-04-21", runtimeMinutes: 54 }],
      },
      new Date(Date.now() - 8 * 60 * 60 * 1000), // stale
    );
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));

    const meta = await seasonMetadata({
      params: Promise.resolve({ mediaType: "tv", tmdbId: "85077", seasonNumber: "1" }),
    });
    expect(meta.title).toBe("Season 1 — The Chosen — Requester");

    const episodeHtml = renderToStaticMarkup(
      await EpisodePage({
        params: Promise.resolve({
          mediaType: "tv",
          tmdbId: "85077",
          seasonNumber: "1",
          episodeNumber: "1",
        }),
      }),
    );
    expect(episodeHtml).not.toContain('aria-label="Episodes"');
    expect(episodeHtml).toContain("Showing what we saved earlier");
  });
});
