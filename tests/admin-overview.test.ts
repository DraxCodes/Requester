import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { account, request, session, user } from "@/server/db/schema";
import {
  listFailedRequests,
  listRecentRequests,
  readOverview,
  startOfUtcWeek,
} from "@/server/admin/overview";
import { countRequestRows, listRequestRowsPage } from "@/server/requests/store";

/**
 * The overview is only allowed to say what the database can prove. These tests
 * pin the windows, the zero buckets and the absence of per-person grouping.
 */

const NOW = Date.UTC(2026, 10, 25, 12, 0, 0); // Wednesday 25 November 2026
const WEEK = 7 * 86_400_000;
let tmdbId = 1_000;

function addRequest(values: {
  mediaType?: "movie" | "tv";
  status?: "requested" | "downloading" | "ready" | "failed";
  createdAt: Date;
  origin?: "asked" | "arr";
  requestedBy?: string | null;
  lastError?: string | null;
}): string {
  const id = randomUUID();
  getDb()
    .insert(request)
    .values({
      id,
      mediaType: values.mediaType ?? "movie",
      tmdbId: tmdbId++,
      arrId: 1,
      status: values.status ?? "requested",
      origin: values.origin ?? "asked",
      statusCheckedAt: null,
      statusStale: false,
      lastError: values.lastError ?? null,
      requestedBy: values.requestedBy ?? null,
      createdAt: values.createdAt,
      updatedAt: values.createdAt,
    })
    .run();
  return id;
}

function addUser(values: { role?: "admin" | "user"; banned?: boolean; name?: string } = {}): string {
  const id = randomUUID();
  const now = new Date(NOW);
  getDb()
    .insert(user)
    .values({
      id,
      name: values.name ?? "Test User",
      email: `${id}@example.test`,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
      role: values.role ?? "user",
      banned: values.banned ?? false,
    })
    .run();
  return id;
}

beforeEach(() => {
  getDb().delete(session).run();
  getDb().delete(account).run();
  getDb().delete(request).run();
  getDb().delete(user).run();
});

describe("the weekly window", () => {
  it("starts on Monday 00:00 UTC", () => {
    expect(new Date(startOfUtcWeek(NOW)).toISOString()).toBe("2026-11-23T00:00:00.000Z");
    // Sunday is still the same week; Monday 00:00 is the boundary.
    expect(startOfUtcWeek(Date.UTC(2026, 10, 22, 23, 59, 59))).toBe(
      Date.UTC(2026, 10, 16, 0, 0, 0),
    );
  });
});

describe("readOverview", () => {
  it("counts statuses, the last seven days and eight aligned weeks", () => {
    const weekStart = startOfUtcWeek(NOW);
    const windowStart = weekStart - 7 * WEEK;
    const admin = addUser({ role: "admin", name: "Alexandra Whitmore" });

    addRequest({ mediaType: "movie", status: "requested", createdAt: new Date(NOW - 3_600_000) });
    addRequest({ mediaType: "tv", status: "requested", createdAt: new Date(NOW - 2 * 86_400_000) });
    addRequest({ mediaType: "movie", status: "downloading", createdAt: new Date(NOW - 8 * 86_400_000) });
    addRequest({ mediaType: "movie", status: "ready", createdAt: new Date(NOW - 3 * 86_400_000) });
    addRequest({ mediaType: "tv", status: "ready", createdAt: new Date(NOW - 30 * 86_400_000) });
    addRequest({
      mediaType: "movie",
      status: "failed",
      createdAt: new Date(NOW - 86_400_000),
      lastError: "unreachable",
      requestedBy: admin,
    });
    // One second before the window is not in any bucket.
    addRequest({ mediaType: "movie", status: "requested", createdAt: new Date(windowStart - 1_000) });

    addUser({ role: "admin", banned: true });
    addUser({ role: "user" });

    getDb()
      .insert(session)
      .values({
        id: randomUUID(),
        token: randomUUID(),
        userId: admin,
        createdAt: new Date(NOW - 60_000),
        updatedAt: new Date(NOW - 60_000),
        expiresAt: new Date(NOW + 3_600_000),
      })
      .run();
    getDb()
      .insert(session)
      .values({
        id: randomUUID(),
        token: randomUUID(),
        userId: admin,
        createdAt: new Date(NOW - 7_200_000),
        updatedAt: new Date(NOW - 7_200_000),
        expiresAt: new Date(NOW - 1_000),
      })
      .run();

    const overview = readOverview(NOW);

    expect(overview.total).toBe(7);
    expect(overview.thisWeek).toBe(4);
    expect(overview.statuses).toEqual({
      requested: 3,
      downloading: 1,
      ready: 2,
      failed: 1,
      cancelled: 0,
      pending: 0,
      declined: 0,
    });
    expect(overview.weeks).toHaveLength(8);
    expect(overview.weeks[0]?.start).toBe(windowStart);
    expect(overview.weeks[7]?.start).toBe(weekStart);
    expect(overview.weeks[7]).toEqual({ start: weekStart, movie: 2, tv: 1 });
    expect(overview.weeks[6]).toEqual({ start: weekStart - WEEK, movie: 2, tv: 0 });
    expect(overview.weeks[3]).toEqual({ start: windowStart + 3 * WEEK, movie: 0, tv: 1 });
    expect(overview.weeks.reduce((sum, week) => sum + week.movie + week.tv, 0)).toBe(6);
    expect(overview.accounts).toEqual({ total: 3, admins: 1, banned: 1 });
    expect(overview.activeSessions).toBe(1);
  });

  it("includes the exact seven-day edge and keeps future-dated rows out of every bucket", () => {
    const weekStart = startOfUtcWeek(NOW);
    // Exactly seven days back is still inside the "asked this week" window.
    addRequest({ createdAt: new Date(NOW - WEEK) });
    // A clock skew just before the old window start is outside every bucket.
    addRequest({ createdAt: new Date(weekStart - 7 * WEEK - 1) });
    // A row dated after "now" is not a request anybody has made yet; it stays in
    // the total but must not open a ninth bucket or inflate the current one.
    addRequest({ createdAt: new Date(NOW + 2 * WEEK), mediaType: "tv" });

    const overview = readOverview(NOW);

    expect(overview.total).toBe(3);
    expect(overview.thisWeek).toBe(1);
    expect(overview.weeks).toHaveLength(8);
    expect(overview.weeks[6]).toEqual({ start: weekStart - WEEK, movie: 1, tv: 0 });
    expect(overview.weeks[7]).toEqual({ start: weekStart, movie: 0, tv: 0 });
    expect(overview.weeks.reduce((sum, week) => sum + week.movie + week.tv, 0)).toBe(1);
  });

  it("groups by nothing but status and media type, so a person's rows are not separable", () => {
    const alex = addUser({ name: "Alexandra Whitmore" });
    const sam = addUser({ name: "Sam Okafor" });
    addRequest({ createdAt: new Date(NOW - 1_000), requestedBy: alex });
    addRequest({ createdAt: new Date(NOW - 2_000), requestedBy: sam });
    addRequest({ createdAt: new Date(NOW - 3_000), requestedBy: alex });

    const overview = readOverview(NOW);

    // The shape of the aggregate is the whole contract: adding a second person
    // changes counts, it cannot produce a per-person series or total.
    expect(overview.statuses).toEqual({
      requested: 3,
      downloading: 0,
      ready: 0,
      failed: 0,
      cancelled: 0,
      pending: 0,
      declined: 0,
    });
    expect(overview.weeks[7]).toEqual({ start: startOfUtcWeek(NOW), movie: 3, tv: 0 });
    expect(Object.keys(overview).sort()).toEqual([
      "accounts",
      "activeSessions",
      "statuses",
      "thisWeek",
      "total",
      "weeks",
    ]);
  });

  it("renders an empty instance as zeros, not an error", () => {
    addUser({ role: "admin" });
    const overview = readOverview(NOW);

    expect(overview.total).toBe(0);
    expect(overview.thisWeek).toBe(0);
    expect(overview.statuses).toEqual({
      requested: 0,
      downloading: 0,
      ready: 0,
      failed: 0,
      cancelled: 0,
      pending: 0,
      declined: 0,
    });
    expect(overview.weeks).toHaveLength(8);
    expect(overview.weeks.every((week) => week.movie === 0 && week.tv === 0)).toBe(true);
    expect(overview.accounts).toEqual({ total: 1, admins: 1, banned: 0 });
  });

  it("excludes passive origin=arr probes from overview totals, statuses, and weekly buckets", () => {
    addRequest({ status: "requested", origin: "asked", createdAt: new Date(NOW - 1_000) });
    addRequest({ status: "ready", origin: "arr", createdAt: new Date(NOW - 2_000) });
    addRequest({ status: "requested", origin: "arr", createdAt: new Date(NOW - 3_000) });

    const overview = readOverview(NOW);

    expect(overview.total).toBe(1);
    expect(overview.thisWeek).toBe(1);
    expect(overview.statuses.ready).toBe(0);
    expect(overview.statuses.requested).toBe(1);
    expect(overview.weeks[7]).toEqual({ start: startOfUtcWeek(NOW), movie: 1, tv: 0 });
  });
});

describe("the bounded lists", () => {
  it("returns five recent requests, newest first, with resolved names", () => {
    const alex = addUser({ name: "Alexandra Whitmore" });
    for (let index = 0; index < 7; index += 1) {
      addRequest({
        createdAt: new Date(NOW - index * 3_600_000),
        requestedBy: index === 0 ? alex : null,
      });
    }

    const recent = listRecentRequests();
    expect(recent).toHaveLength(5);
    expect(recent[0]?.requestedBy).toBe("Alexandra");
    expect(recent[0]?.createdAt.getTime()).toBe(NOW);
    expect(recent[4]?.createdAt.getTime()).toBe(NOW - 4 * 3_600_000);
  });

  it("returns only failed rows for the attention block", () => {
    addRequest({ status: "failed", createdAt: new Date(NOW - 60_000), lastError: "refused" });
    addRequest({ status: "ready", createdAt: new Date(NOW - 120_000) });
    addRequest({ status: "failed", createdAt: new Date(NOW - 180_000), lastError: "unreachable" });

    const failed = listFailedRequests(3);
    expect(failed).toHaveLength(2);
    expect(failed.every((item) => item.status === "failed")).toBe(true);
    expect(failed.map((item) => item.lastError)).toEqual(["refused", "unreachable"]);
  });
});

describe("SQL paging over requests", () => {
  it("pages 23 rows at ten, with a status filter", () => {
    for (let index = 0; index < 23; index += 1) {
      addRequest({
        status: index % 2 === 0 ? "ready" : "requested",
        createdAt: new Date(NOW - index * 60_000),
      });
    }

    expect(countRequestRows()).toBe(23);
    expect(countRequestRows("ready")).toBe(12);

    const first = listRequestRowsPage({ limit: 10, offset: 0 });
    const second = listRequestRowsPage({ limit: 10, offset: 10 });
    const third = listRequestRowsPage({ limit: 10, offset: 20 });
    const ids = [...first, ...second, ...third].map((row) => row.id);

    expect([first.length, second.length, third.length]).toEqual([10, 10, 3]);
    expect(new Set(ids).size).toBe(23);
    expect(first[0]?.createdAt.getTime()).toBe(NOW);

    const ready = listRequestRowsPage({ limit: 5, offset: 0, status: "ready" });
    expect(ready).toHaveLength(5);
    expect(ready.every((row) => row.status === "ready")).toBe(true);
  });
});