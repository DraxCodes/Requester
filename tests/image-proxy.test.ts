import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "../src/app/api/img/[...path]/route";
import { posterUrl, tmdbImageUrl } from "@/lib/poster";
import { getSessionUser } from "@/server/auth/session";

/**
 * The proxy's whole job is to refuse anything that is not a TMDB image path.
 * The route takes path segments, never a URL, so these tests try the ways a
 * caller might smuggle one in.
 *
 * The session is mocked rather than exercised: these tests are about the
 * allowlist, and the 404 for an anonymous caller has its own case below.
 */

vi.mock("@/server/auth/session", () => ({ getSessionUser: vi.fn() }));

const sessionMock = vi.mocked(getSessionUser);

beforeEach(() => {
  sessionMock.mockResolvedValue({ id: "test", name: "Test", email: "test@example.test", role: "admin" });
});

function callRoute(path: string[]) {
  return GET(new Request("http://requester.test/api/img"), {
    params: Promise.resolve({ path }),
  });
}

describe("the TMDB image allowlist", () => {
  it("rebuilds a valid TMDB path", () => {
    expect(tmdbImageUrl(["t", "p", "w500", "abc123.jpg"])).toBe(
      "https://image.tmdb.org/t/p/w500/abc123.jpg",
    );
    expect(tmdbImageUrl(["t", "p", "w780", "abc_123-4.webp"])).toBe(
      "https://image.tmdb.org/t/p/w780/abc_123-4.webp",
    );
    // Profile photos use TMDB's height-based 2x size.
    expect(tmdbImageUrl(["t", "p", "h632", "abc123.jpg"])).toBe(
      "https://image.tmdb.org/t/p/h632/abc123.jpg",
    );
  });

  it("rejects the unbounded original size", () => {
    expect(tmdbImageUrl(["t", "p", "original", "abc_123-4.webp"])).toBeNull();
  });

  it("rejects a URL smuggled in as a segment or as the wrong shape", () => {
    for (const path of [
      ["https://example.com/a.jpg"],
      ["t", "p", "w500", "https://example.com/a.jpg"],
      ["http", "p", "w500", "a.jpg"],
      ["t", "p", "w999", "a.jpg"],
      ["t", "p", "w500"],
      ["t", "p", "w500", "a.jpg", "extra"],
      ["t", "p", "w500", "a.svg"],
      ["t", "p", "w500", "a.html"],
      ["t", "p", "w500", "../a.jpg"],
      ["t", "p", "w500", "a.jpg?x=1"],
      ["t", "p", "w500", ""],
    ]) {
      expect(tmdbImageUrl(path), path.join("/")).toBeNull();
    }
  });

  it("builds a local poster URL and rejects a non-image path", () => {
    expect(posterUrl("/abc123.jpg", "w342")).toBe("/api/img/t/p/w342/abc123.jpg");
    // Profile photos use TMDB's height-based 2x size; the proxy allows it like
    // any other fixed size segment.
    expect(posterUrl("/abc123.jpg", "h632")).toBe("/api/img/t/p/h632/abc123.jpg");
    expect(posterUrl(null)).toBeNull();
    expect(posterUrl("abc123.jpg")).toBeNull();
    expect(posterUrl("/abc.svg")).toBeNull();
    expect(posterUrl("/../abc.jpg")).toBeNull();
  });
});

describe("GET /api/img/[...path]", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("serves the upstream image with an immutable cache and no sniffing", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const response = await callRoute(["t", "p", "w342", "abc123.jpg"]);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(response.headers.get("cache-control")).toContain("immutable");
    // Session-gated responses must not be handed out by a shared cache.
    expect(response.headers.get("cache-control")).toContain("private");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));

    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.toString()).toBe("https://image.tmdb.org/t/p/w342/abc123.jpg");
    expect(init.redirect).toBe("error");
  });

  it("serves nothing to a caller without a session", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    sessionMock.mockResolvedValueOnce(null);

    const response = await callRoute(["t", "p", "w342", "abc123.jpg"]);

    expect(response.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never opens a socket for a rejected path", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    for (const path of [
      ["https://example.com/a.jpg"],
      ["t", "p", "w500", "../a.jpg"],
      ["t", "p", "w999", "a.jpg"],
      ["t", "p", "w500", "a.svg"],
    ]) {
      const response = await callRoute(path);
      expect(response.status, path.join("/")).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps a missing upstream image to 404 and anything else to 502", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("gone", { status: 404 })));
    expect((await callRoute(["t", "p", "w500", "a.jpg"])).status).toBe(404);

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("nope", { status: 500 })));
    expect((await callRoute(["t", "p", "w500", "a.jpg"])).status).toBe(502);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("<html>", { headers: { "content-type": "text/html" } })),
    );
    expect((await callRoute(["t", "p", "w500", "a.jpg"])).status).toBe(502);

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));
    expect((await callRoute(["t", "p", "w500", "a.jpg"])).status).toBe(502);
  });

  it("rejects oversized content-length early without reading the body", async () => {
    let pulled = false;
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>(
      {
        pull() {
          pulled = true;
        },
        cancel() {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(stream, {
          status: 200,
          headers: { "content-type": "image/jpeg", "content-length": String(9_000_000) },
        }),
      ),
    );

    const response = await callRoute(["t", "p", "w500", "huge.jpg"]);
    expect(response.status).toBe(502);
    expect(pulled).toBe(false);
    expect(cancelled).toBe(true);
  });

  it("cancels and rejects an upstream stream that exceeds the byte cap", async () => {
    let chunksSent = 0;
    let cancelled = false;
    const chunk = new Uint8Array(3_000_000);
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          chunksSent += 1;
          controller.enqueue(chunk);
        },
        cancel() {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(stream, {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        }),
      ),
    );

    const response = await callRoute(["t", "p", "w500", "streamed.jpg"]);
    expect(response.status).toBe(502);
    expect(cancelled).toBe(true);
    // 3 chunks = 9 MB > 8 MB cap, stopped immediately without reading forever.
    expect(chunksSent).toBe(3);
  });
});