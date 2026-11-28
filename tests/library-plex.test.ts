import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { libraryItem, mediaServer } from "@/server/db/schema";
import {
  listMediaServers,
  saveMediaServer,
  syncPlex,
  testPlex,
} from "@/server/library";
import { listPlexSections, parsePlexPage } from "@/server/library/plex";

/**
 * The Plex adapter, at the seam where every branch is reachable without a port.
 *
 * The fixtures use Plex's real JSON shape: identity is in `Guid[].id`, never in
 * the top-level `guid`, and a page is `MediaContainer.Metadata`.
 */

const PLEX_BASE = "http://plex.test:32400";
const PLEX_TOKEN = "plex-token-1234567890";

function configurePlex() {
  const result = saveMediaServer({
    kind: "plex",
    label: "Plex",
    baseUrl: PLEX_BASE,
    secret: PLEX_TOKEN,
  });
  if (!result.ok) throw new Error(result.error);
}

type Reply = { status: number; body: unknown };
type Handler = (url: URL, init: RequestInit) => Reply;
type Routes = Record<string, Handler>;

function stub(routes: Routes) {
  const calls: Array<{ path: string; headers: Record<string, string> }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : String(input));
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ path: `${url.pathname}${url.search}`, headers });
    const handler = routes[url.pathname];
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

function movie(ratingKey: string, tmdbId: number, title = "A Film") {
  return {
    ratingKey,
    type: "movie",
    title,
    year: 1999,
    Guid: [{ id: `imdb://tt0133093` }, { id: `tmdb://${tmdbId}` }],
  };
}

function show(ratingKey: string, tmdbId: number, leafCount?: number) {
  return {
    ratingKey,
    type: "show",
    title: "A Series",
    year: 2011,
    Guid: [{ id: `tmdb://${tmdbId}` }],
    ...(leafCount === undefined ? {} : { leafCount }),
  };
}

function page(rows: unknown[], totalSize?: number) {
  return {
    MediaContainer: {
      size: rows.length,
      ...(totalSize === undefined ? {} : { totalSize }),
      Metadata: rows,
    },
  };
}

function sections(rows: unknown[]) {
  return { MediaContainer: { size: rows.length, Directory: rows } };
}

beforeEach(() => {
  const db = getDb();
  db.delete(libraryItem).run();
  db.delete(mediaServer).run();
});

describe("parsing a Plex page", () => {
  it("reads the TMDB id from Guid[], not the top-level agent guid", () => {
    const titles = parsePlexPage(
      page([{ ...movie("1", 603, "The Matrix"), guid: "plex://movie/abc" }]),
    );

    expect(titles).toHaveLength(1);
    expect(titles[0]).toMatchObject({
      sourceItemId: "1",
      mediaType: "movie",
      tmdbId: 603,
      title: "The Matrix",
      year: 1999,
      episodeCount: null,
    });
  });

  it("skips an item with no TMDB GUID instead of guessing from the title", () => {
    const titles = parsePlexPage(
      page([
        { ratingKey: "2", type: "movie", title: "The Matrix", Guid: [{ id: "imdb://tt0133093" }] },
        { ratingKey: "3", type: "movie", title: "No ids at all" },
      ]),
    );

    expect(titles).toHaveLength(0);
  });

  it("skips a series with zero episodes but keeps one whose count Plex omitted", () => {
    const titles = parsePlexPage(page([show("4", 1399, 0), show("5", 94997)]));

    expect(titles).toHaveLength(1);
    expect(titles[0]).toMatchObject({ tmdbId: 94997, episodeCount: null });
  });

  it("ignores rows that are neither a film nor a show", () => {
    const titles = parsePlexPage(
      page([{ ratingKey: "6", type: "artist", title: "A Band", Guid: [{ id: "tmdb://99" }] }]),
    );
    expect(titles).toHaveLength(0);
  });
});

describe("reading the library", () => {
  it("keeps movie and show sections and skips the rest", async () => {
    configurePlex();
    const { fetchImpl, calls } = stub({
      "/library/sections": () => ({
        status: 200,
        body: sections([
          { key: "1", type: "movie", title: "Movies" },
          { key: "2", type: "show", title: "TV Shows" },
          { key: "3", type: "artist", title: "Music" },
          { key: "4", type: "photo", title: "Photos" },
        ]),
      }),
    });

    const result = await listPlexSections({ fetchImpl });

    expect(result).toEqual({
      ok: true,
      sections: [
        { key: "1", type: "movie", title: "Movies" },
        { key: "2", type: "show", title: "TV Shows" },
      ],
    });
    expect(calls[0]?.headers["X-Plex-Token"]).toBe(PLEX_TOKEN);
    expect(calls[0]?.headers.accept).toBe("application/json");
  });

  it("paginates until the declared total is reached", async () => {
    configurePlex();
    const first = Array.from({ length: 500 }, (_, index) => movie(`m${index}`, 1000 + index));
    const last = [movie("last", 2000)];

    const { fetchImpl, calls } = stub({
      "/library/sections": () => ({
        status: 200,
        body: sections([{ key: "1", type: "movie", title: "Movies" }]),
      }),
      "/library/sections/1/all": (url) => {
        const start = url.searchParams.get("X-Plex-Container-Start");
        return {
          status: 200,
          body: start === "0" ? page(first, 501) : page(last, 501),
        };
      },
    });

    const result = await syncPlex({ fetchImpl });

    expect(result.ok).toBe(true);
    expect(calls.filter((call) => call.path.startsWith("/library/sections/1/all"))).toHaveLength(2);
    expect(calls.some((call) => call.path.includes("includeGuids=1"))).toBe(true);
    expect(calls.some((call) => call.path.includes("X-Plex-Container-Start=500"))).toBe(true);
  });

  it("stops at a short page when Plex gave no total", async () => {
    configurePlex();
    const { fetchImpl, calls } = stub({
      "/library/sections": () => ({
        status: 200,
        body: sections([{ key: "2", type: "show", title: "TV Shows" }]),
      }),
      "/library/sections/2/all": () => ({ status: 200, body: page([show("7", 1399, 73)]) }),
    });

    const result = await syncPlex({ fetchImpl });

    expect(result.ok).toBe(true);
    expect(
      calls.filter(
        (call) => call.path.startsWith("/library/sections/2/all") && call.path.includes("type=2"),
      ),
    ).toHaveLength(1);
  });

  it("reports a refused token as an enum, never as the token", async () => {
    configurePlex();
    const { fetchImpl } = stub({
      "/library/sections": () => ({ status: 401, body: { error: "unauthorized" } }),
    });

    const result = await syncPlex({ fetchImpl });

    expect(result).toEqual({ ok: false, failure: "refused" });
    expect(JSON.stringify(result)).not.toContain(PLEX_TOKEN);
  });

  it("refuses a sweep that hits the page cap instead of storing a truncated one", async () => {
    configurePlex();
    const fullPage = Array.from({ length: 500 }, (_, index) => movie(`m${index}`, 1000 + index));
    const { fetchImpl, calls } = stub({
      "/library/sections": () => ({
        status: 200,
        body: sections([{ key: "1", type: "movie", title: "Movies" }]),
      }),
      // Always claims one more row exists, so only the cap can end the sweep.
      "/library/sections/1/all": () => ({
        status: 200,
        body: { MediaContainer: { size: 500, totalSize: 100_001, Metadata: fullPage } },
      }),
    });

    const result = await syncPlex({ fetchImpl });

    expect(result).toEqual({ ok: false, failure: "rejected" });
    expect(calls).toHaveLength(201);
    expect(listMediaServers()[0]).toMatchObject({
      itemCount: 0,
      lastSyncedAt: null,
      lastSyncError: "rejected",
    });
  });

  it("reports an unreachable host without a body", async () => {
    configurePlex();
    const result = await syncPlex({ fetchImpl: unreachable });
    expect(result).toEqual({ ok: false, failure: "unreachable" });
  });

  it("refuses to guess when no Plex row exists", async () => {
    const { fetchImpl, calls } = stub({});
    const result = await syncPlex({ fetchImpl });
    expect(result).toEqual({ ok: false, failure: "unconfigured" });
    expect(calls).toHaveLength(0);
  });
});

describe("test connection", () => {
  it("answers with the library count for a stored token", async () => {
    configurePlex();
    const { fetchImpl, calls } = stub({
      "/library/sections": () => ({
        status: 200,
        body: sections([
          { key: "1", type: "movie", title: "Movies" },
          { key: "2", type: "show", title: "TV Shows" },
        ]),
      }),
    });

    const result = await testPlex({ baseUrl: PLEX_BASE }, { fetchImpl });

    expect(result).toEqual({ ok: true, sections: 2, attempted: true });
    expect(calls[0]?.headers["X-Plex-Token"]).toBe(PLEX_TOKEN);
  });

  it("uses a typed token before it is saved", async () => {
    const { fetchImpl, calls } = stub({
      "/library/sections": () => ({ status: 200, body: sections([]) }),
    });

    const result = await testPlex(
      { baseUrl: PLEX_BASE, secret: "typed-token" },
      { fetchImpl },
    );

    expect(result).toMatchObject({ ok: true, sections: 0, attempted: true });
    expect(calls[0]?.headers["X-Plex-Token"]).toBe("typed-token");
  });

  it("does not send a request when there is no token", async () => {
    const { fetchImpl, calls } = stub({});
    const result = await testPlex({ baseUrl: PLEX_BASE }, { fetchImpl });
    expect(result).toMatchObject({ ok: false, failure: "unconfigured", attempted: false });
    expect(calls).toHaveLength(0);
  });
});