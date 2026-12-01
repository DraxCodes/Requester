import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { appSetting, integration } from "@/server/db/schema";
import { saveIntegration } from "@/server/settings";
import { saveStorageFloorGb } from "@/server/capacity/floor";
import { lesserQualityOptions, readAskWarning } from "@/server/capacity";

/**
 * What an ask would cost, before anything is written.
 *
 * The stub is Radarr as this app actually reads it: a disk, a collection of
 * profiles, the global size bands, and the library for a typical runtime. Every
 * test here is about the *refusal* — that the numbers arrive, that a cheaper
 * profile is offered only when it is genuinely cheaper, and that the whole thing
 * goes quiet when it has nothing honest to say.
 */

const GB = 1024 ** 3;
const MB = 1024 ** 2;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

// Two profiles either side of the one the admin chose, plus one with the same
// ceiling under a different name — the last is not an offer.
const PROFILES = [
  { id: 7, name: "Bluray-1080p", items: [{ quality: { id: 1, name: "Bluray-1080p" }, allowed: true, maxSize: 120 }] },
  { id: 5, name: "WEBDL-720p", items: [{ quality: { id: 2, name: "WEBDL-720p" }, allowed: true, maxSize: 40 }] },
  { id: 6, name: "Remux-2160p", items: [{ quality: { id: 3, name: "Remux-2160p" }, allowed: true, maxSize: 400 }] },
  { id: 8, name: "Bluray-1080p (alt)", items: [{ quality: { id: 4, name: "Bluray-1080p" }, allowed: true, maxSize: 120 }] },
];

/** Radarr with `freeGb` on /storage and a library whose films run 100 minutes. */
function radarr(freeGb: number, { calls = { count: 0 } } = {}) {
  const fetchImpl = (async (input: RequestInfo | URL) => {
    calls.count += 1;
    const url = String(input);
    if (url.includes("/diskspace")) return jsonResponse([{ path: "/storage", freeSpace: freeGb * GB, totalSpace: 500 * GB }]);
    if (url.includes("/qualityprofile")) return jsonResponse(PROFILES);
    if (url.includes("/qualitydefinition")) return jsonResponse([]);
    if (url.includes("/movie")) return jsonResponse([{ runtime: 100 }, { runtime: 100 }, { runtime: 100 }]);
    return jsonResponse({}, 404);
  }) as unknown as typeof fetch;

  return { fetchImpl, calls };
}

beforeEach(() => {
  const db = getDb();
  db.delete(integration).run();
  db.delete(appSetting).run();
  saveIntegration({ type: "radarr", label: "Radarr", baseUrl: "http://radarr.test:7878", secret: "radarr-key-1234567890abcd" });
});

describe("lesserQualityOptions", () => {
  it("offers only genuinely cheaper profiles, cheapest first", () => {
    const options = lesserQualityOptions(PROFILES, new Map(), {
      runtimeMinutes: 100,
      selectedRate: 120,
      selectedId: 7,
    });

    // 40 MB/min only: the equal 120 in another name and the 400 Remux are not
    // answers to "you are out of room".
    expect(options.map((option) => option.name)).toEqual(["WEBDL-720p"]);
    expect(options[0]!.estimateBytes).toBe(Math.round(100 * 40 * MB));
  });

  it("caps the list, because three is a choice and five is a menu", () => {
    const many = [
      { id: 1, name: "A", items: [{ allowed: true, maxSize: 10 }] },
      { id: 2, name: "B", items: [{ allowed: true, maxSize: 20 }] },
      { id: 3, name: "C", items: [{ allowed: true, maxSize: 30 }] },
      { id: 4, name: "D", items: [{ allowed: true, maxSize: 40 }] },
    ];
    const options = lesserQualityOptions(many, new Map(), { runtimeMinutes: 100, selectedRate: 120, selectedId: 9 });

    expect(options.map((option) => option.qualityProfileId)).toEqual([1, 2, 3]);
  });

  it("says nothing when the runtime is unknown", () => {
    expect(lesserQualityOptions(PROFILES, new Map(), { runtimeMinutes: null, selectedRate: 120, selectedId: 7 })).toEqual(
      [],
    );
  });
});

describe("readAskWarning", () => {
  it("stops an ask that would take the disk under the floor", async () => {
    // 100 min × 120 MB = 11.7 GB off a 30 GB disk leaves 18.3, under the 20 GB
    // floor, so the ask is refused with the numbers that refused it.
    const { fetchImpl } = radarr(30);
    const warning = await readAskWarning(
      { mediaType: "movie", rootFolder: "/storage/Movies", qualityProfileId: 7, runtimeMinutes: 100 },
      { fetchImpl },
    );

    expect(warning).not.toBeNull();
    expect(warning!.estimateBytes).toBe(Math.round(100 * 120 * MB));
    expect(warning!.freeAfterBytes).toBe(30 * GB - Math.round(100 * 120 * MB));
    expect(warning!.floorBytes).toBe(20 * GB);
    expect(warning!.path).toBe("/storage");
    expect(warning!.lessers.map((option) => option.name)).toEqual(["WEBDL-720p"]);
  });

  it("uses the library's typical runtime when the title's is not known", async () => {
    const { fetchImpl } = radarr(30);
    const warning = await readAskWarning(
      { mediaType: "movie", rootFolder: "/storage/Movies", qualityProfileId: 7 },
      { fetchImpl },
    );

    // The stub's three films all run 100 minutes, so the estimate is the same as
    // the explicit case — the point is that it was measured, not assumed.
    expect(warning!.estimateBytes).toBe(Math.round(100 * 120 * MB));
  });

  it("says nothing when the ask fits", async () => {
    const { fetchImpl } = radarr(100);
    expect(
      await readAskWarning({ mediaType: "movie", rootFolder: "/storage", qualityProfileId: 7, runtimeMinutes: 100 }, { fetchImpl }),
    ).toBeNull();
  });

  it("says nothing for television, and does not go asking", async () => {
    const { fetchImpl, calls } = radarr(1);
    expect(
      await readAskWarning({ mediaType: "tv", rootFolder: "/storage/TV", qualityProfileId: 7, runtimeMinutes: 45 }, { fetchImpl }),
    ).toBeNull();
    expect(calls.count).toBe(0);
  });

  it("says nothing when the admin turned the warning off", async () => {
    saveStorageFloorGb(0);
    const { fetchImpl, calls } = radarr(1);
    expect(
      await readAskWarning({ mediaType: "movie", rootFolder: "/storage", qualityProfileId: 7, runtimeMinutes: 100 }, { fetchImpl }),
    ).toBeNull();
    expect(calls.count).toBe(0);
  });

  it("says nothing when no disk answered", async () => {
    const fetchImpl = (async () => jsonResponse({}, 404)) as unknown as typeof fetch;
    expect(
      await readAskWarning({ mediaType: "movie", rootFolder: "/storage", qualityProfileId: 7, runtimeMinutes: 100 }, { fetchImpl }),
    ).toBeNull();
  });
});