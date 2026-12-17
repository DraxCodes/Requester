import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { appSetting, integration, request } from "@/server/db/schema";
import { saveIntegration } from "@/server/settings";
import { approveRequest, createRequest, declineRequest } from "@/server/requests";
import { saveStorageFloorGb } from "@/server/capacity/floor";
import { saveApprovalSettings } from "@/server/capacity/approval";
import type { SessionUser } from "@/server/auth/session";

/**
 * The approval gate, end to end through the seam the route calls.
 *
 * The point of the gate is that a big ask is *held* by the server: no arr write,
 * a row in `pending`, and a number that explains itself. Nothing the asker taps
 * gets past it — `confirm` answers the floor, not the household's policy — and
 * only an admin's approve sends the add.
 */

const GB = 1024 ** 3;
const MB = 1024 ** 2;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const DRAFT = { title: "Solaris", tmdbId: 42, year: 1972, runtime: 100, titleSlug: "solaris-42" };

// 120 MB/min × 100 min = 11.7 GB, under the 20 GB cap.
const PROFILES = [
  { id: 7, name: "Bluray-1080p", items: [{ quality: { id: 1, name: "Bluray-1080p" }, allowed: true, maxSize: 120 }] },
  { id: 5, name: "WEBDL-720p", items: [{ quality: { id: 2, name: "WEBDL-720p" }, allowed: true, maxSize: 40 }] },
];

const SERIES_DRAFT = {
  title: "The Expanse",
  tvdbId: 280619,
  titleSlug: "the-expanse",
  seasons: [{ seasonNumber: 1, monitored: true }],
};

/**
 * One stub for both apps: `freeGb` left, the lookup draft it answers with, and
 * the shows already on disk. Every write is logged.
 */
function radarr({
  freeGb,
  series = [],
  draft = SERIES_DRAFT,
}: {
  freeGb: number;
  series?: unknown[];
  draft?: Record<string, unknown>;
}) {
  const writes: { path: string; body: Record<string, unknown> }[] = [];

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const path = url.replace(/^https?:\/\/[^/]+/, "");

    if (method !== "GET") {
      writes.push({ path, body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {} });
      return jsonResponse({ ...DRAFT, id: 99 }, 201);
    }

    if (url.includes("/movie/lookup")) {
      // The lookup answers for whichever tmdb id was asked about, the way arr
      // does; a fixed draft would make every second title "not found".
      const term = decodeURIComponent(url);
      const tmdbId = Number(/tmdb:(\d+)/.exec(term)?.[1] ?? DRAFT.tmdbId);
      return jsonResponse([{ ...DRAFT, tmdbId }]);
    }
    if (url.includes("/series/lookup")) return jsonResponse([draft]);
    if (url.includes("/diskspace")) return jsonResponse([{ path: "/storage", freeSpace: freeGb * GB, totalSpace: 1000 * GB }]);
    if (url.includes("/qualityprofile")) return jsonResponse(PROFILES);
    if (url.includes("/qualitydefinition")) return jsonResponse([]);
    if (url.includes("/movie?tmdbId=")) return jsonResponse([]);
    if (url.includes("/series?tvdbId=")) return jsonResponse([]);
    if (url.includes("/movie")) return jsonResponse([{ runtime: 100 }]);
    if (url.includes("/series")) return jsonResponse(series);
    return jsonResponse({}, 404);
  }) as unknown as typeof fetch;

  return { fetchImpl, writes };
}

const ASK = { mediaType: "movie" as const, tmdbId: 42 };
const ADMIN: SessionUser = { id: "admin-1", name: "Drax", email: "drax@example.test", role: "admin" };

beforeEach(() => {
  const db = getDb();
  db.delete(request).run();
  db.delete(integration).run();
  db.delete(appSetting).run();

  saveIntegration({ type: "radarr", label: "Radarr", baseUrl: "http://radarr.test:7878", secret: "radarr-key-1234567890abcd" });
  db.update(integration).set({ qualityProfileId: 7, rootFolder: "/storage/Movies" }).run();

  // The floor is its own lane with its own tests. Here it is off so a warning
  // cannot be mistaken for the gate.
  saveStorageFloorGb(0);
});

describe("a film that trips a trigger", () => {
  it("is held with its number, and nothing reaches arr", async () => {
    // 300 GB free, 11.7 GB ask: under the 20 GB cap, under a tenth of the free
    // space. Nothing trips, so this one should go through — the control case.
    const fits = radarr({ freeGb: 300 });
    const added = await createRequest(ASK, null, { fetchImpl: fits.fetchImpl });
    expect(added.status).toBe("requested");
    expect(fits.writes).toHaveLength(1);

    // 100 GB free: 11.7 GB is over a tenth, so the proportion trigger holds it.
    const held = radarr({ freeGb: 100 });
    const state = await createRequest({ mediaType: "movie", tmdbId: 43 }, null, { fetchImpl: held.fetchImpl });

    expect(state.status).toBe("pending");
    expect(state.warning).toBeNull();
    expect(held.writes).toEqual([]);

    const row = getDb()
      .select()
      .from(request)
      .all()
      .find((entry) => entry.tmdbId === 43)!;
    expect(row.status).toBe("pending");
    expect(row.arrId).toBeNull();
    expect(row.estimatedBytes).toBe(Math.round(100 * 120 * MB));
    expect(row.qualityProfileId).toBe(7);
    expect(row.decidedBy).toBeNull();
  });

  it("is held when it is over the absolute cap even with room to spare", async () => {
    saveApprovalSettings({ capGb: 10, percentOfFree: 0, autoMovie: true, autoTv: false });
    const { fetchImpl, writes } = radarr({ freeGb: 900 });

    const state = await createRequest(ASK, null, { fetchImpl });

    expect(state.status).toBe("pending");
    expect(writes).toEqual([]);
  });

  it("cannot be talked past with confirm", async () => {
    saveApprovalSettings({ capGb: 10, percentOfFree: 0, autoMovie: true, autoTv: false });
    const { fetchImpl, writes } = radarr({ freeGb: 900 });

    // `confirm` answers the floor warning; it is not a policy override.
    const state = await createRequest({ ...ASK, confirm: true }, null, { fetchImpl });

    expect(state.status).toBe("pending");
    expect(writes).toEqual([]);
  });

  it("is held when the admin turned films' auto-approve off", async () => {
    saveApprovalSettings({ capGb: 0, percentOfFree: 0, autoMovie: false, autoTv: false });
    const { fetchImpl, writes } = radarr({ freeGb: 900 });

    const state = await createRequest(ASK, null, { fetchImpl });

    expect(state.status).toBe("pending");
    expect(writes).toEqual([]);
  });

  it("stays held on a second tap, without asking arr twice", async () => {
    saveApprovalSettings({ capGb: 10, percentOfFree: 0, autoMovie: true, autoTv: false });
    const { fetchImpl, writes } = radarr({ freeGb: 900 });

    await createRequest(ASK, null, { fetchImpl });
    const again = await createRequest(ASK, null, { fetchImpl });

    expect(again.status).toBe("pending");
    expect(writes).toEqual([]);
    expect(getDb().select().from(request).all()).toHaveLength(1);
  });
});

describe("a series", () => {
  it("waits by default, because nothing can size it yet", async () => {
    saveIntegration({ type: "sonarr", label: "Sonarr", baseUrl: "http://sonarr.test:8989", secret: "sonarr-key-1234567890abcd" });
    getDb().update(integration).set({ qualityProfileId: 7, rootFolder: "/storage/Tv" }).run();

    const { fetchImpl, writes } = radarr({ freeGb: 900 });
    const state = await createRequest({ mediaType: "tv", tmdbId: 280619, tvdbId: 280619 }, null, { fetchImpl });

    expect(state.status).toBe("pending");
    expect(writes).toEqual([]);

    const row = getDb().select().from(request).all()[0]!;
    expect(row.estimatedBytes).toBeNull();
  });

  it("goes straight through when the admin has said so", async () => {
    saveApprovalSettings({ capGb: 0, percentOfFree: 0, autoMovie: true, autoTv: true });
    saveIntegration({ type: "sonarr", label: "Sonarr", baseUrl: "http://sonarr.test:8989", secret: "sonarr-key-1234567890abcd" });
    getDb().update(integration).set({ qualityProfileId: 7, rootFolder: "/storage/Tv" }).run();

    const { fetchImpl, writes } = radarr({ freeGb: 900 });
    const state = await createRequest({ mediaType: "tv", tmdbId: 280619, tvdbId: 280619 }, null, { fetchImpl });

    expect(state.status).toBe("requested");
    expect(writes).toHaveLength(1);
  });
});

describe("an admin's decision", () => {
  beforeEach(async () => {
    saveApprovalSettings({ capGb: 10, percentOfFree: 0, autoMovie: true, autoTv: false });
  });

  it("approve sends the same profile that was held, and stamps who said yes", async () => {
    // A 2 GB cap so the 3.9 GB 720p copy waits too: the point is which profile
    // approval sends, not which one it would have been allowed to.
    saveApprovalSettings({ capGb: 2, percentOfFree: 0, autoMovie: true, autoTv: false });

    const held = radarr({ freeGb: 900 });
    await createRequest({ ...ASK, qualityProfileId: 5 }, null, { fetchImpl: held.fetchImpl });
    expect(held.writes).toEqual([]);

    const approving = radarr({ freeGb: 900 });
    const state = await approveRequest(ASK, ADMIN, { fetchImpl: approving.fetchImpl });

    expect(state.status).toBe("requested");
    expect(approving.writes).toHaveLength(1);
    expect(approving.writes[0]!.body.qualityProfileId).toBe(5);

    const row = getDb().select().from(request).all()[0]!;
    expect(row.status).toBe("requested");
    expect(row.arrId).toBe(99);
    expect(row.decidedBy).toBe(ADMIN.id);
    expect(row.decidedAt).not.toBeNull();
  });

  it("decline writes nothing, keeps the number, and leaves the ask repeatable", async () => {
    const held = radarr({ freeGb: 900 });
    await createRequest(ASK, null, { fetchImpl: held.fetchImpl });

    const { fetchImpl, writes } = radarr({ freeGb: 900 });
    const declined = await declineRequest(ASK, ADMIN, { fetchImpl });

    expect(declined.status).toBe("declined");
    expect(writes).toEqual([]);

    const row = getDb().select().from(request).all()[0]!;
    expect(row.status).toBe("declined");
    expect(row.decidedBy).toBe(ADMIN.id);
    expect(row.estimatedBytes).toBe(Math.round(100 * 120 * MB));

    // Asking again is new intent: the row goes back to pending, not a second row.
    const again = await createRequest(ASK, null, { fetchImpl: radarr({ freeGb: 900 }).fetchImpl });
    expect(again.status).toBe("pending");
    expect(getDb().select().from(request).all()).toHaveLength(1);
  });

  it("stops once when the disk has fallen under the floor, then takes a confirm", async () => {
    await createRequest(ASK, null, { fetchImpl: radarr({ freeGb: 900 }).fetchImpl });

    // Floor on, 30 GB free: approving now would leave 18.3 GB.
    saveStorageFloorGb(20);
    const { fetchImpl, writes } = radarr({ freeGb: 30 });

    const stopped = await approveRequest(ASK, ADMIN, { fetchImpl });
    expect(stopped.status).toBe("pending");
    expect(stopped.warning).not.toBeNull();
    expect(writes).toEqual([]);

    const forced = radarr({ freeGb: 30 });
    const approved = await approveRequest({ ...ASK, confirm: true }, ADMIN, { fetchImpl: forced.fetchImpl });
    expect(approved.status).toBe("requested");
    expect(forced.writes).toHaveLength(1);
  });
});

const SIZED_DRAFT = {
  ...SERIES_DRAFT,
  runtime: 45,
  seasons: [
    { seasonNumber: 0, monitored: false, statistics: { totalEpisodeCount: 2, episodeCount: 2 } },
    { seasonNumber: 1, monitored: true, statistics: { totalEpisodeCount: 10, episodeCount: 10 } },
  ],
};

/** A house that already keeps a 45-minute drama at 30 GB an episode. */
const SHOW_ON_DISK = {
  id: 7,
  tvdbId: 999,
  title: "Another Show",
  runtime: 45,
  added: "2026-11-01T00:00:00Z",
  statistics: { sizeOnDisk: 300 * GB, episodeFileCount: 10 },
};

describe("a series with a price", () => {
  const TV = { mediaType: "tv" as const, tmdbId: 280619, tvdbId: 280619 };

  beforeEach(() => {
    saveApprovalSettings({ capGb: 20, percentOfFree: 0, autoMovie: true, autoTv: true });
    saveIntegration({ type: "sonarr", label: "Sonarr", baseUrl: "http://sonarr.test:8989", secret: "sonarr-key-1234567890abcd" });
    getDb().update(integration).set({ qualityProfileId: 7, rootFolder: "/storage/Tv" }).run();
  });

  it("is measured from the house's own episodes and held over the cap", async () => {
    const { fetchImpl, writes } = radarr({ freeGb: 900, series: [SHOW_ON_DISK], draft: SIZED_DRAFT });

    const state = await createRequest(TV, null, { fetchImpl });

    expect(state.status).toBe("pending");
    expect(writes).toEqual([]);

    const row = getDb().select().from(request).all()[0]!;
    // 10 episodes x 45 minutes x (30 GB / 45 minutes) = 300 GB.
    expect(row.estimatedBytes).toBe(300 * GB);
  });

  it("goes through when the same ask fits under the cap", async () => {
    saveApprovalSettings({ capGb: 500, percentOfFree: 0, autoMovie: true, autoTv: true });
    const { fetchImpl, writes } = radarr({ freeGb: 900, series: [SHOW_ON_DISK], draft: SIZED_DRAFT });

    const state = await createRequest(TV, null, { fetchImpl });

    expect(state.status).toBe("requested");
    expect(writes).toHaveLength(1);
  });

  it("falls back to the profile's ceiling when nothing comparable is on disk", async () => {
    saveApprovalSettings({ capGb: 20, percentOfFree: 0, autoMovie: true, autoTv: true });
    // No shows on disk: the rate comes from the 120 MB/min profile.
    const { fetchImpl } = radarr({ freeGb: 900, series: [], draft: SIZED_DRAFT });

    const state = await createRequest(TV, null, { fetchImpl });

    expect(state.status).toBe("pending");
    expect(getDb().select().from(request).all()[0]!.estimatedBytes).toBe(Math.round(10 * 45 * 120 * MB));
  });

  it("cannot be sized when the draft carries no episode counts, so the switch decides", async () => {
    const { fetchImpl, writes } = radarr({ freeGb: 900, series: [SHOW_ON_DISK] });

    // SERIES_DRAFT has seasons without a statistics block: no count, no estimate.
    const state = await createRequest(TV, null, { fetchImpl });

    expect(state.status).toBe("requested");
    expect(writes).toHaveLength(1);
    expect(getDb().select().from(request).all()[0]!.estimatedBytes).toBeNull();
  });
});

describe("a series limit set apart from the film limit", () => {
  it("judges the ask against the series ceiling", async () => {
    // Films wait over 20 GB; series over 500 GB. A 300 GB season run should
    // pass, which it cannot do if the two pairs are read as one.
    saveApprovalSettings({ capGb: 20, percentOfFree: 0, tvCapGb: 500, autoMovie: true, autoTv: true });
    saveIntegration({ type: "sonarr", label: "Sonarr", baseUrl: "http://sonarr.test:8989", secret: "sonarr-key-1234567890abcd" });
    getDb().update(integration).set({ qualityProfileId: 7, rootFolder: "/storage/Tv" }).run();

    const { fetchImpl, writes } = radarr({ freeGb: 900, series: [SHOW_ON_DISK], draft: SIZED_DRAFT });
    const state = await createRequest({ mediaType: "tv", tmdbId: 280619, tvdbId: 280619 }, null, { fetchImpl });

    expect(state.status).toBe("requested");
    expect(writes).toHaveLength(1);
  });

  it("still enforces fixed capGb even when /diskspace fails", async () => {
    saveApprovalSettings({ capGb: 10, percentOfFree: 0, autoMovie: true, autoTv: false });
    const base = radarr({ freeGb: 900 });
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/diskspace")) return jsonResponse({ error: "down" }, 500);
      return base.fetchImpl(input, init);
    }) as typeof fetch;

    const state = await createRequest(ASK, null, { fetchImpl });
    expect(state.status).toBe("pending");
    expect(base.writes).toEqual([]);
  });

  it("refreshes immediately when approving a pending request already in Arr's library", async () => {
    saveApprovalSettings({ capGb: 10, percentOfFree: 0, autoMovie: true, autoTv: false });
    await createRequest(ASK, null, { fetchImpl: radarr({ freeGb: 900 }).fetchImpl });

    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/movie?tmdbId=42")) return jsonResponse([{ id: 88, tmdbId: 42, hasFile: true }]);
      if (url.includes("/movie/88")) return jsonResponse({ id: 88, hasFile: true });
      if (url.includes("/queue")) return jsonResponse({ totalRecords: 0, records: [] });
      if (url.includes("/diskspace")) return jsonResponse([{ path: "/storage", freeSpace: 500 * GB, totalSpace: 1000 * GB }]);
      if (url.includes("/qualityprofile")) return jsonResponse(PROFILES);
      if (url.includes("/qualitydefinition")) return jsonResponse([]);
      return jsonResponse({}, 404);
    }) as typeof fetch;

    const approved = await approveRequest(ASK, ADMIN, { fetchImpl });
    expect(approved.status).toBe("ready");
  });

  it("scales TV lesser-profile options consistently with sampled estimates and avoids looping", async () => {
    saveApprovalSettings({ capGb: 0, percentOfFree: 0, tvCapGb: 0, tvPercentOfFree: 0, autoMovie: true, autoTv: true });
    saveStorageFloorGb(100);
    saveIntegration({ type: "sonarr", label: "Sonarr", baseUrl: "http://sonarr.test:8989", secret: "sonarr-key-1234567890abcd" });
    getDb().update(integration).set({ qualityProfileId: 7, rootFolder: "/storage/Tv" }).run();

    // Disk has 250 GB free, floor is 100 GB.
    // Profile 7 (120 MB/min) sampled at 300 GB -> leaves -50 GB (under 100 GB floor -> warns).
    // Profile 5 (40 MB/min, 1/3 of 120) scales sampled estimate to 100 GB -> leaves 150 GB (>= 100 GB floor -> proceeds!).
    const first = radarr({ freeGb: 250, series: [SHOW_ON_DISK], draft: SIZED_DRAFT });
    const warned = await createRequest({ mediaType: "tv", tmdbId: 280619, tvdbId: 280619 }, null, { fetchImpl: first.fetchImpl });
    expect(warned.warning).not.toBeNull();
    const lesser = warned.warning!.lessers.find((o) => o.qualityProfileId === 5);
    expect(lesser?.estimateBytes).toBe(100 * GB);

    const second = radarr({ freeGb: 250, series: [SHOW_ON_DISK], draft: SIZED_DRAFT });
    const chosen = await createRequest(
      { mediaType: "tv", tmdbId: 280619, tvdbId: 280619, qualityProfileId: 5 },
      null,
      { fetchImpl: second.fetchImpl },
    );
    expect(chosen.warning).toBeNull();
    expect(chosen.status).toBe("requested");
    expect(second.writes).toHaveLength(1);
    expect(second.writes[0]!.body.qualityProfileId).toBe(5);
  });
});
