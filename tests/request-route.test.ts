import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "../src/app/api/request/route";
import { getSessionUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { integration, mediaCache, request } from "@/server/db/schema";

/**
 * The route's refusals, which are the whole security story of this lane.
 *
 * A request is worth money to the wrong caller: every accepted POST can spend
 * the admin's arr key and ask a server to download gigabytes. So the order is
 * fixed and each guard is tested on its own — session before the body, the body
 * before any title, and a title the app has never cached or asked for before any
 * socket. The last test is the shape of that promise: a spy on `fetch` that must
 * stay at zero calls when the title is unknown.
 */

vi.mock("@/server/auth/session", () => ({ getSessionUser: vi.fn() }));

const sessionMock = vi.mocked(getSessionUser);

function post(body: unknown, raw?: string) {
  return POST(
    new Request("http://requester.test/api/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: raw ?? JSON.stringify(body),
    }),
  );
}

const VALID = { mediaType: "movie", tmdbId: 603, tvdbId: null, intent: "request" as const };

function cacheTitle(tmdbId = 603) {
  getDb()
    .insert(mediaCache)
    .values({
      tmdbId,
      mediaType: "movie",
      payload: JSON.stringify({ tmdbId, mediaType: "movie", title: "The Matrix", posterPath: null }),
      fetchedAt: new Date(),
    })
    .run();
}

beforeEach(() => {
  const db = getDb();
  db.delete(request).run();
  db.delete(integration).run();
  db.delete(mediaCache).run();
  sessionMock.mockReset();
  vi.unstubAllGlobals();
});

describe("who may call it", () => {
  it("answers 401 before it reads the body", async () => {
    sessionMock.mockResolvedValue(null);

    // Not even parseable JSON: an anonymous caller learns nothing about the
    // parser, and pays no work.
    const response = await post(null, "{ not json");

    expect(response.status).toBe(401);
  });

  it("answers 405 to a GET, naming POST", async () => {
    const response = await GET();
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
  });
});

describe("what a body may say", () => {
  beforeEach(() => {
    sessionMock.mockResolvedValue({ id: "u1", name: "Watcher", email: "w@example.test", role: "admin" });
  });

  it("answers 400 to anything that is not the one shape", async () => {
    for (const body of [
      {},
      { ...VALID, mediaType: "person" },
      { ...VALID, mediaType: undefined },
      { ...VALID, tmdbId: 0 },
      { ...VALID, tmdbId: 1.5 },
      { ...VALID, tmdbId: "603" },
      { ...VALID, intent: "download" },
      { ...VALID, intent: undefined },
    ]) {
      const response = await post(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
  });

  it("answers 400 to unparseable JSON", async () => {
    expect((await post(null, "{ not json")).status).toBe(400);
  });
});

describe("a title the app has never seen", () => {
  beforeEach(() => {
    sessionMock.mockResolvedValue({ id: "u1", name: "Watcher", email: "w@example.test", role: "admin" });
  });

  it("answers 404 without opening a socket, for every intent", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    expect((await post(VALID)).status).toBe(404);
    expect((await post({ ...VALID, intent: "refresh" })).status).toBe(404);
    expect((await post({ ...VALID, intent: "probe" })).status).toBe(404);

    // The guard is what stops an arbitrary integer spending the admin's key.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepts a title browse has cached", async () => {
    cacheTitle();
    // No integration row: the answer is the setup sentence, not a 404 — the
    // title is known, so the route reached the seam.
    const response = await post({ ...VALID, intent: "refresh" });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "none", blocked: "unconfigured" });
  });

  it("probes a cached title and reaches the same setup answer", async () => {
    cacheTitle();

    const response = await post({ ...VALID, intent: "probe" });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "none", blocked: "unconfigured" });
  });

  it("accepts a title a request row already names", async () => {
    getDb()
      .insert(request)
      .values({
        id: "r1",
        mediaType: "movie",
        tmdbId: 603,
        arrId: 42,
        status: "requested",
        statusCheckedAt: new Date(),
        statusStale: false,
        lastError: null,
        requestedBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();

    const response = await post({ ...VALID, intent: "refresh" });

    // Fresh row, so the TTL answers from SQLite and no socket opens.
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "requested", blocked: null });
  });
});
describe("who may decide a request", () => {
  it("refuses a user's approve and decline, and changes nothing", async () => {
    sessionMock.mockResolvedValue({ id: "u2", name: "Sam", email: "s@example.test", role: "user" });
    cacheTitle();

    for (const intent of ["approve", "decline"] as const) {
      const response = await post({ mediaType: "movie", tmdbId: 603, intent });
      // 403 rather than 404: the caller is known, the verb is known, and the
      // answer is that this verb is not theirs. Nothing was written.
      expect(response.status).toBe(403);
    }

    expect(getDb().select().from(request).all()).toEqual([]);
  });
});
