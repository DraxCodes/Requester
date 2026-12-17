import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { integration } from "@/server/db/schema";
import { saveIntegration } from "@/server/settings";
import { medianRuntime, profileMegabytesPerMinute, qualityDefinitionSizes, readCapacity } from "@/server/capacity";

const GB = 1024 * 1024 * 1024;
const MB = 1024 * 1024;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

beforeEach(() => {
  const db = getDb();
  db.delete(integration).run();
  saveIntegration({ type: "radarr", label: "Radarr", baseUrl: "http://radarr.test:7878", secret: "radarr-key-1234567890abcd" });
});

describe("profileMegabytesPerMinute", () => {
  it("reads the largest allowed band", () => {
    const body = {
      id: 7,
      items: [
        { quality: { name: "Bluray-1080p" }, allowed: true, maxSize: 120 },
        { quality: { name: "WEBDL-720p" }, allowed: true, maxSize: 40 },
        { quality: { name: "Remux" }, allowed: false, maxSize: 400 },
      ],
    };
    expect(profileMegabytesPerMinute(body)).toBe(120);
  });

  it("inherits the size from the global quality definitions, as Radarr ships them", () => {
    // Measured shape: the profile's own maxSize is null; the numbers live in
    // /qualitydefinition, keyed by quality id.
    const profile = {
      items: [
        { quality: { id: 7, name: "Bluray-1080p" }, allowed: true, maxSize: null },
        { quality: { id: 4, name: "WEBDL-720p" }, allowed: false, maxSize: null },
      ],
    };
    const definitions = qualityDefinitionSizes([
      { quality: { id: 7 }, maxSize: 200 },
      { quality: { id: 4 }, maxSize: 60 },
    ]);
    expect(profileMegabytesPerMinute(profile, definitions)).toBe(200);
  });

  it("prefers a size the profile sets itself", () => {
    const profile = { items: [{ quality: { id: 7 }, allowed: true, maxSize: 150 }] };
    expect(profileMegabytesPerMinute(profile, new Map([[7, 200]]))).toBe(150);
  });

  it("recurses into allowed quality groups and returns null when an allowed quality is unlimited", () => {
    const definitions = qualityDefinitionSizes([
      { quality: { id: 3 }, maxSize: 80 },
      { quality: { id: 12 }, maxSize: 60 },
      { quality: { id: 31 }, maxSize: 0 },
    ]);
    const grouped = {
      items: [
        {
          name: "WEB 1080p",
          allowed: true,
          items: [
            { quality: { id: 3, name: "WEBDL-1080p" }, allowed: false },
            { quality: { id: 12, name: "WEBRip-1080p" }, allowed: false },
          ],
        },
      ],
    };
    expect(profileMegabytesPerMinute(grouped, definitions)).toBe(80);

    const withUnlimited = {
      items: [
        { quality: { id: 3, name: "WEBDL-1080p" }, allowed: true },
        { quality: { id: 31, name: "Remux-2160p" }, allowed: true },
      ],
    };
    expect(profileMegabytesPerMinute(withUnlimited, definitions)).toBeNull();
  });

  it("is null when nothing is allowed", () => {
    expect(profileMegabytesPerMinute({ items: [{ allowed: false, maxSize: 120 }] })).toBeNull();
    expect(profileMegabytesPerMinute(null)).toBeNull();
  });
});

describe("medianRuntime", () => {
  it("takes the middle of the library's runtimes", () => {
    expect(medianRuntime([{ runtime: 90 }, { runtime: 110 }, { runtime: 400 }])).toBe(110);
  });

  it("ignores films with no runtime", () => {
    expect(medianRuntime([{ runtime: 0 }, { runtime: 100 }])).toBe(100);
    expect(medianRuntime([])).toBeNull();
  });
});

describe("readCapacity", () => {
  it("multiplies the profile's ceiling by the library's typical runtime", async () => {
    const payload = [
      { path: "/storage", freeSpace: 47 * GB, totalSpace: 500 * GB },
    ];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/diskspace")) return jsonResponse(payload);
      if (url.includes("/qualityprofile/7")) return jsonResponse({ items: [{ allowed: true, maxSize: 120 }] });
      if (url.includes("/qualitydefinition")) return jsonResponse([]);
      if (url.includes("/movie")) return jsonResponse([{ runtime: 90 }, { runtime: 100 }, { runtime: 110 }]);
      return jsonResponse({}, 404);
    }) as typeof fetch;

    const capacity = await readCapacity(
      { mediaType: "movie", rootFolder: "/storage/Movies", qualityProfileId: 7 },
      { fetchImpl },
    );

    // 100 minutes × 120 MB = 11.7 GB, and 47 GB of room fits four of those.
    expect(capacity.estimateBytes).toBe(Math.round(100 * 120 * MB));
    expect(capacity.fits).toBe(4);
    expect(capacity.disk?.freeBytes).toBe(47 * GB);
  });

  it("says nothing about size when the profile is unknown", async () => {
    const fetchImpl = (async () => jsonResponse([{ path: "/storage", freeSpace: 1, totalSpace: 2 }])) as unknown as typeof fetch;
    const capacity = await readCapacity(
      { mediaType: "movie", rootFolder: "/storage", qualityProfileId: null },
      { fetchImpl },
    );
    expect(capacity.estimateBytes).toBeNull();
    expect(capacity.fits).toBeNull();
  });

  it("returns early without extra arr calls when diskspace is unavailable", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return jsonResponse({}, 500);
    }) as unknown as typeof fetch;
    const capacity = await readCapacity(
      { mediaType: "movie", rootFolder: "/storage", qualityProfileId: 7 },
      { fetchImpl },
    );
    expect(capacity).toEqual({ disk: null, estimateBytes: null, fits: null });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("/diskspace");
  });

  it("does not guess for television yet", async () => {
    const fetchImpl = (async () => jsonResponse([{ path: "/storage", freeSpace: 1, totalSpace: 2 }])) as unknown as typeof fetch;
    const capacity = await readCapacity(
      { mediaType: "tv", rootFolder: "/storage", qualityProfileId: 4 },
      { fetchImpl },
    );
    expect(capacity.estimateBytes).toBeNull();
  });
});