import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/server/db";
import { appSetting, integration, mediaCache, shelf } from "@/server/db/schema";
import { searchTitles } from "@/server/metadata";
import { saveTmdbCredential } from "@/server/settings";
import { relaxQuery, searchVariants } from "@/lib/search";

const V3_KEY = "0123456789abcdef0123456789abcdef";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function movie(id: number, title: string) {
  return {
    id,
    media_type: "movie",
    title,
    release_date: "2025-01-01",
    overview: "…",
    poster_path: "/p.jpg",
    backdrop_path: null,
    vote_average: 7,
  };
}

beforeEach(() => {
  const db = getDb();
  db.delete(appSetting).run();
  db.delete(integration).run();
  db.delete(shelf).run();
  db.delete(mediaCache).run();
  delete process.env.TMDB_API_KEY;
  vi.unstubAllGlobals();
});

describe("relaxQuery", () => {
  it("drops a leading article", () => {
    expect(relaxQuery("The Batman")).toBe("Batman");
    expect(relaxQuery("an Education")).toBe("Education");
  });

  it("drops punctuation but keeps the words", () => {
    expect(relaxQuery("Dune: Part Two")).toBe("Dune Part Two");
    expect(relaxQuery("Spider-Man: No Way Home")).toBe("Spider Man No Way Home");
  });

  it("keeps an apostrophe, because a name can live on it", () => {
    expect(relaxQuery("Schindler's List")).toBe("Schindler's List");
  });

  it("collapses whitespace and survives nothing at all", () => {
    expect(relaxQuery("  The   Matrix  ")).toBe("Matrix");
    expect(relaxQuery("   ")).toBe("");
  });
});

describe("searchVariants", () => {
  it("offers the typed words first and the relaxed words second", () => {
    expect(searchVariants("The Batman")).toEqual(["The Batman", "Batman"]);
  });

  it("does not repeat itself when relaxing changes nothing", () => {
    expect(searchVariants("Dunkirk")).toEqual(["Dunkirk"]);
  });

  it("has nothing to try for an empty query", () => {
    expect(searchVariants("   ")).toEqual([]);
  });
});

describe("searchTitles", () => {
  it("asks once when the typed words work", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ results: [movie(1, "Dunkirk")], total_pages: 1 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await searchTitles({ query: "Dunkirk" });

    expect(result.state).toBe("fresh");
    expect(result.titles).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("tries the relaxed words when the typed ones find nothing", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ results: [], total_pages: 0 }))
      .mockResolvedValueOnce(jsonResponse({ results: [movie(2, "Batman")], total_pages: 1 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await searchTitles({ query: "The Batman" });

    expect(result.titles[0]?.title).toBe("Batman");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const second = (fetchMock.mock.calls[1] as [URL])[0];
    expect(second.toString()).toContain("/search/multi");
    expect(second.searchParams.get("query")).toBe("Batman");
  });

  it("asks the two typed catalogues when multi finds nothing at all", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = vi.fn(async (input: URL) => {
      const path = input.toString();
      // Real `/search/movie` and `/search/tv` responses omit `media_type`.
      if (path.includes("/search/movie")) {
        return jsonResponse({
          results: [
            { id: 3, title: "Dune", release_date: "2021-09-15", poster_path: "/p.jpg" },
            { id: 3, title: "Dune", release_date: "2021-09-15", poster_path: "/p.jpg" },
          ],
          total_pages: 1,
        });
      }
      if (path.includes("/search/tv")) {
        return jsonResponse({
          results: [{ id: 4, name: "Dune: Prophecy", first_air_date: "2024-11-17", poster_path: "/p.jpg" }],
          total_pages: 1,
        });
      }
      return jsonResponse({ results: [], total_pages: 0 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await searchTitles({ query: "Dune" });

    expect(result.titles.map((title) => `${title.mediaType}:${title.tmdbId}:${title.title}`)).toEqual([
      "movie:3:Dune",
      "tv:4:Dune: Prophecy",
    ]);
    // The multi call, then the two catalogues — never more.
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("does not re-ask while somebody is paging a multi-page query", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ results: [], total_pages: 3 }));
    vi.stubGlobal("fetch", fetchMock);

    await searchTitles({ query: "The Batman", page: 2 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("falls back to the relaxed query on page 2+ when the original query had no results", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ results: [], total_pages: 0 }))
      .mockResolvedValueOnce(jsonResponse({ results: [movie(2, "Batman Returns")], total_pages: 4 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await searchTitles({ query: "The Batman", page: 2 });

    expect(result.page).toBe(2);
    expect(result.totalPages).toBe(4);
    expect(result.titles.map((title) => title.title)).toEqual(["Batman Returns"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("preserves the requested page number when search fails", async () => {
    saveTmdbCredential(V3_KEY);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));

    const result = await searchTitles({ query: "Dune", page: 3 });

    expect(result.state).toBe("error");
    expect(result.page).toBe(3);
  });
});