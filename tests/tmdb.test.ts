import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/server/db";
import { appSetting, integration, mediaCache, shelf } from "@/server/db/schema";
import { getRow } from "@/server/metadata";
import { fetchTrending, TmdbRequestError } from "@/server/metadata/tmdb";
import { saveTmdbCredential } from "@/server/settings";

const V3_KEY = "0123456789abcdef0123456789abcdef";
const V4_TOKEN = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmYWtlIn0.c2lnbmF0dXJl";

const trending = {
  results: [
    {
      id: 94997,
      media_type: "tv",
      name: "House of the Dragon",
      first_air_date: "2022-08-21",
      overview: "Dragons.",
      poster_path: "/tv.jpg",
      backdrop_path: "/tv-bg.jpg",
      vote_average: 8.4,
    },
    {
      id: 693134,
      media_type: "movie",
      title: "Dune: Part Two",
      release_date: "2024-02-27",
      overview: "Sand.",
      poster_path: "/movie.jpg",
      backdrop_path: null,
      vote_average: 8.2,
    },
    { id: 123, media_type: "person", name: "Not a title" },
    { id: 456, media_type: "movie" },
  ],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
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

describe("the TMDB client", () => {
  it("uses a bearer header for a v4 token and keeps it out of the URL", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(trending));
    const titles = await fetchTrending(
      { value: V4_TOKEN, kind: "bearer", source: "settings" },
      fetchMock,
    );

    expect(titles).toHaveLength(2);
    expect(titles[0]).toMatchObject({
      tmdbId: 94997,
      mediaType: "tv",
      title: "House of the Dragon",
      year: 2022,
      posterPath: "/tv.jpg",
    });
    expect(titles[1]).toMatchObject({ tmdbId: 693134, mediaType: "movie", year: 2024 });

    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.toString()).toContain("/trending/all/week");
    expect(url.searchParams.get("language")).toBe("en-GB");
    expect(url.searchParams.get("api_key")).toBeNull();
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${V4_TOKEN}`);
    expect(init.redirect).toBe("error");
  });

  it("uses a query parameter for a v3 key and no Authorization header", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(trending));
    await fetchTrending({ value: V3_KEY, kind: "key", source: "settings" }, fetchMock);

    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.searchParams.get("api_key")).toBe(V3_KEY);
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it("surfaces an upstream status without inventing data", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("", { status: 401 }));
    await expect(
      fetchTrending({ value: V3_KEY, kind: "key", source: "settings" }, fetchMock),
    ).rejects.toBeInstanceOf(TmdbRequestError);
  });
});

describe("the shelf cache", () => {
  it("fetches once, then serves the snapshot until it is forced", async () => {
    saveTmdbCredential(V3_KEY);
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(trending));
    vi.stubGlobal("fetch", fetchMock);

    const first = await getRow("trending-week");
    expect(first.state).toBe("fresh");
    expect(first.titles).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const second = await getRow("trending-week");
    expect(second.state).toBe("fresh");
    expect(second.titles.map((title) => title.title)).toEqual(["House of the Dragon", "Dune: Part Two"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await getRow("trending-week", { force: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps the last good wall when TMDB fails", async () => {
    saveTmdbCredential(V3_KEY);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(trending)));
    await getRow("trending-week");

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    const stale = await getRow("trending-week", { force: true });

    expect(stale.state).toBe("stale");
    expect(stale.titles).toHaveLength(2);
    expect(stale.fetchedAt).toBeInstanceOf(Date);
  });

  it("reports an empty shelf differently with and without a key", async () => {
    const unconfigured = await getRow("trending-week");
    expect(unconfigured.state).toBe("unconfigured");
    expect(unconfigured.titles).toEqual([]);

    saveTmdbCredential(V3_KEY);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    const failed = await getRow("trending-week");
    expect(failed.state).toBe("error");
    expect(failed.titles).toEqual([]);
  });
});