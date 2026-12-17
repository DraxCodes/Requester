import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "../src/app/api/request/route";
import { getSessionUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { integration, mediaCache, request } from "@/server/db/schema";
import { saveIntegration } from "@/server/settings";
import { saveStoredDefaults } from "@/server/arr";
import { saveApprovalSettings } from "@/server/capacity/approval";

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

function post(
  body: unknown,
  raw?: string,
  headers: Record<string, string> = { "content-type": "application/json" },
) {
  return POST(
    new Request("http://requester.test/api/request", {
      method: "POST",
      headers,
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

describe("CSRF, seasons validation, cancel authorization and qualityProfileId guards", () => {
  const ADMIN = { id: "u1", name: "Watcher", email: "w@example.test", role: "admin" as const };
  const ALICE = { id: "u2", name: "Alice", email: "a@example.test", role: "user" as const };
  const BOB = { id: "u3", name: "Bob", email: "b@example.test", role: "user" as const };

  it("rejects non-JSON Content-Type with 415", async () => {
    sessionMock.mockResolvedValue(ADMIN);
    cacheTitle();
    const response = await post(VALID, undefined, { "content-type": "text/plain" });
    expect(response.status).toBe(415);
  });

  it("rejects an untrusted Origin header with 403 and accepts a trusted one", async () => {
    sessionMock.mockResolvedValue(ADMIN);
    cacheTitle();

    const evil = await post(
      { ...VALID, intent: "refresh" },
      undefined,
      { "content-type": "application/json", origin: "https://evil.example" },
    );
    expect(evil.status).toBe(403);

    const trusted = await post(
      { ...VALID, intent: "refresh" },
      undefined,
      { "content-type": "application/json", origin: "https://requester.test" },
    );
    expect(trusted.status).toBe(200);
  });

  it("rejects malformed seasons with 400 and allows year-based seasons up to 9999", async () => {
    sessionMock.mockResolvedValue(ADMIN);
    cacheTitle();

    for (const seasons of ["1", ["1"], [-1], [1.5], [10000], [1, "bad"]]) {
      const response = await post({ ...VALID, seasons });
      expect(response.status, JSON.stringify(seasons)).toBe(400);
    }

    const ok = await post({ ...VALID, intent: "refresh", seasons: [2024] });
    expect(ok.status).toBe(200);
  });

  it("returns 403 when another non-admin user tries to cancel someone else's request", async () => {
    cacheTitle();
    getDb()
      .insert(request)
      .values({
        id: "r-alice",
        mediaType: "movie",
        tmdbId: 603,
        arrId: null,
        status: "pending",
        requestedBy: ALICE.id,
        origin: "asked",
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();

    sessionMock.mockResolvedValue(BOB);
    const forbidden = await post({ ...VALID, intent: "cancel" });
    expect(forbidden.status).toBe(403);
    expect(getDb().select().from(request).get()?.status).toBe("pending");

    // The requester themselves can withdraw their own pending request without touching arr.
    sessionMock.mockResolvedValue(ALICE);
    const withdrawn = await post({ ...VALID, intent: "cancel" });
    expect(withdrawn.status).toBe(200);
    expect(await withdrawn.json()).toMatchObject({ status: "cancelled", canCancel: false });
  });

  it("rejects an arbitrary non-lesser qualityProfileId from a non-admin with 400", async () => {
    sessionMock.mockResolvedValue(ALICE);
    cacheTitle(42);
    saveIntegration({ type: "radarr", label: "Radarr", baseUrl: "http://radarr.test:7878", secret: "radarr-key-1234567890abcd" });
    saveStoredDefaults("radarr", { qualityProfileId: 7, rootFolder: "/storage/Movies" });
    saveApprovalSettings({ capGb: 0, percentOfFree: 0, autoMovie: true, autoTv: true });

    const profiles = [
      { id: 7, name: "Bluray-1080p", items: [{ quality: { id: 1 }, allowed: true, maxSize: 120 }] },
      { id: 6, name: "Remux-2160p", items: [{ quality: { id: 3 }, allowed: true, maxSize: 400 }] },
      { id: 5, name: "WEBDL-720p", items: [{ quality: { id: 2 }, allowed: true, maxSize: 40 }] },
    ];
    const writes: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if ((init?.method ?? "GET") !== "GET") {
        writes.push(url);
        return new Response(JSON.stringify({ id: 99 }), { status: 201 });
      }
      if (url.includes("/movie?tmdbId=")) return new Response("[]", { status: 200 });
      if (url.includes("/movie/lookup")) {
        return new Response(JSON.stringify([{ tmdbId: 42, title: "Solaris", runtime: 100 }]), { status: 200 });
      }
      if (url.includes("/diskspace")) {
        return new Response(JSON.stringify([{ path: "/storage", freeSpace: 500e9, totalSpace: 1000e9 }]), { status: 200 });
      }
      if (url.includes("/qualityprofile")) return new Response(JSON.stringify(profiles), { status: 200 });
      if (url.includes("/qualitydefinition")) return new Response("[]", { status: 200 });
      return new Response("{}", { status: 404 });
    });

    const response = await post({ mediaType: "movie", tmdbId: 42, intent: "request", qualityProfileId: 6 });
    expect(response.status).toBe(400);
    expect(writes).toEqual([]);
  });
});
