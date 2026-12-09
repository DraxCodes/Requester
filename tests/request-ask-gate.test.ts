import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { appSetting, integration, request } from "@/server/db/schema";
import { saveIntegration } from "@/server/settings";
import { createRequest } from "@/server/requests";
import { saveStorageFloorGb } from "@/server/capacity/floor";
import { saveApprovalSettings } from "@/server/capacity/approval";

/**
 * "Block and confirm", end to end through the seam the route calls.
 *
 * The point of the gate is that the *first* POST is refused by the server: no
 * arr write, no row, and a sentence explaining why. The second POST is how a
 * person says yes — either `confirm` for the same profile or a cheaper
 * `qualityProfileId` — and both are explicit. A client that gated its own
 * button would pass none of these tests, because the add would already be on
 * the wire.
 */

const GB = 1024 ** 3;
const MB = 1024 ** 2;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const DRAFT = { title: "Solaris", tmdbId: 42, year: 1972, runtime: 100, titleSlug: "solaris-42" };

const PROFILES = [
  { id: 7, name: "Bluray-1080p", items: [{ quality: { id: 1, name: "Bluray-1080p" }, allowed: true, maxSize: 120 }] },
  { id: 5, name: "WEBDL-720p", items: [{ quality: { id: 2, name: "WEBDL-720p" }, allowed: true, maxSize: 40 }] },
];

/** Radarr with `freeGb` left, and a log of every write it was sent. */
function radarr({ freeGb }: { freeGb: number }) {
  const writes: { path: string; body: Record<string, unknown> }[] = [];

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const path = url.replace(/^https?:\/\/[^/]+/, "");

    if (method !== "GET") {
      writes.push({ path, body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {} });
      return jsonResponse({ ...DRAFT, id: 99 }, 201);
    }

    if (url.includes("/movie/lookup")) return jsonResponse([DRAFT]);
    if (url.includes("/diskspace")) return jsonResponse([{ path: "/storage", freeSpace: freeGb * GB, totalSpace: 500 * GB }]);
    if (url.includes("/qualityprofile")) return jsonResponse(PROFILES);
    if (url.includes("/qualitydefinition")) return jsonResponse([]);
    if (url.includes("/movie?tmdbId=")) return jsonResponse([]);
    if (url.includes("/movie")) return jsonResponse([{ runtime: 100 }]);
    return jsonResponse({}, 404);
  }) as unknown as typeof fetch;

  return { fetchImpl, writes };
}

const ASK = { mediaType: "movie" as const, tmdbId: 42 };

beforeEach(() => {
  const db = getDb();
  db.delete(request).run();
  db.delete(integration).run();
  db.delete(appSetting).run();

  saveIntegration({ type: "radarr", label: "Radarr", baseUrl: "http://radarr.test:7878", secret: "radarr-key-1234567890abcd" });
  // The setup step's two answers live on the integration row.
  db.update(integration).set({ qualityProfileId: 7, rootFolder: "/storage/Movies" }).run();

  // This file is about the floor. The approval gate has its own tests, so it is
  // configured to let everything through here rather than shadowing the floor.
  saveApprovalSettings({ capGb: 0, percentOfFree: 0, autoMovie: true, autoTv: true });
});

describe("the first ask", () => {
  it("is refused by the server when it would eat the floor, and writes nothing", async () => {
    // 11.7 GB off 30 GB leaves 18.3, under the default 20 GB floor.
    const { fetchImpl, writes } = radarr({ freeGb: 30 });

    const state = await createRequest(ASK, null, { fetchImpl });

    expect(state.status).toBe("none");
    expect(state.warning).not.toBeNull();
    expect(state.warning!.estimateBytes).toBe(Math.round(100 * 120 * MB));
    expect(state.warning!.lessers.map((option) => option.name)).toEqual(["WEBDL-720p"]);

    // Nothing reached arr to be added, and nothing was recorded locally.
    expect(writes).toEqual([]);
    expect(getDb().select().from(request).all()).toEqual([]);
  });

  it("goes straight through when it fits", async () => {
    const { fetchImpl, writes } = radarr({ freeGb: 100 });

    const state = await createRequest(ASK, null, { fetchImpl });

    expect(state.warning).toBeNull();
    expect(state.status).toBe("requested");
    expect(writes).toHaveLength(1);
    expect(writes[0]!.body.qualityProfileId).toBe(7);
  });
});

describe("the second ask", () => {
  it("confirms the same profile when the person says ask anyway", async () => {
    const { fetchImpl, writes } = radarr({ freeGb: 30 });

    const state = await createRequest({ ...ASK, confirm: true }, null, { fetchImpl });

    expect(state.warning).toBeNull();
    expect(state.status).toBe("requested");
    expect(writes).toHaveLength(1);
    expect(writes[0]!.body.qualityProfileId).toBe(7);
  });

  it("takes the cheaper profile the person chose, and only that one changes", async () => {
    const { fetchImpl, writes } = radarr({ freeGb: 30 });

    const state = await createRequest({ ...ASK, qualityProfileId: 5 }, null, { fetchImpl });

    expect(state.warning).toBeNull();
    expect(state.status).toBe("requested");
    expect(writes).toHaveLength(1);
    // The chosen profile replaces the admin's; the folder stays where the admin
    // put it, because a person choosing a smaller file is not redesigning setup.
    expect(writes[0]!.body.qualityProfileId).toBe(5);
    expect(writes[0]!.body.rootFolderPath).toBe("/storage/Movies");
  });

  it("still warns when the chosen profile would not fit either", async () => {
    // A disk with 3 GB left cannot take even the 720p copy (3.9 GB), so the
    // choice is a smaller file, not a free pass past the floor.
    const { fetchImpl, writes } = radarr({ freeGb: 3 });

    const state = await createRequest({ ...ASK, qualityProfileId: 5 }, null, { fetchImpl });

    expect(state.status).toBe("none");
    expect(state.warning).not.toBeNull();
    expect(writes).toEqual([]);
  });
});

describe("when the admin turned the warning off", () => {
  it("asks arr without a word about space", async () => {
    saveStorageFloorGb(0);
    const { fetchImpl, writes } = radarr({ freeGb: 21 });

    const state = await createRequest(ASK, null, { fetchImpl });

    expect(state.warning).toBeNull();
    expect(state.status).toBe("requested");
    expect(writes).toHaveLength(1);
  });
});