import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { getDb } from "@/server/db";
import { mediaCache, request } from "@/server/db/schema";

// The page is a server component; the only two things it needs from Next are the
// router context (used by its client islands) and the session.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/server/auth/session", async () => {
  const actual = await vi.importActual<typeof import("@/server/auth/session")>("@/server/auth/session");
  return { ...actual, getSessionUser: vi.fn() };
});

import { getSessionUser } from "@/server/auth/session";
import { RequestStatusChip } from "@/components/request/request-chip";
import { STALE_FRESHNESS } from "@/lib/request-copy";
import RequestsPage from "@/app/(app)/requests/page";

const sessionMock = vi.mocked(getSessionUser);

/**
 * The queue, as a surface.
 *
 * The gate's behaviour is tested through the seam; this is the one thing that
 * test cannot see: that an admin's page actually draws the block, and that a
 * household member's page does not. It renders the real component with a real
 * row, so a broken prop or a condition that never fires fails here.
 */

const ADMIN = { id: "u1", name: "Drax", email: "d@example.test", role: "admin" as const };
const USER = { id: "u2", name: "Sam", email: "s@example.test", role: "user" as const };

function seedPending({ estimatedBytes = 12 * 1024 ** 3 }: { estimatedBytes?: number | null } = {}) {
  const now = new Date();
  getDb()
    .insert(mediaCache)
    .values({
      tmdbId: 42,
      mediaType: "movie",
      payload: JSON.stringify({ tmdbId: 42, mediaType: "movie", title: "Solaris", posterPath: null, year: 1972 }),
      fetchedAt: now,
    })
    .run();
  getDb()
    .insert(request)
    .values({
      id: "r-pending",
      mediaType: "movie",
      tmdbId: 42,
      arrId: null,
      status: "pending",
      statusCheckedAt: null,
      statusStale: false,
      lastError: null,
      requestedBy: null,
      origin: "asked",
      seasonScope: null,
      estimatedBytes,
      qualityProfileId: 7,
      decidedBy: null,
      decidedAt: null,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

beforeEach(() => {
  const db = getDb();
  db.delete(request).run();
  db.delete(mediaCache).run();
  sessionMock.mockReset();
});

describe("the approval queue", () => {
  it("is drawn for an admin, with the ask and its number", async () => {
    seedPending();
    sessionMock.mockResolvedValue(ADMIN);

    const html = renderToStaticMarkup(await RequestsPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain("data-approval-queue");
    expect(html).toContain("Waiting for you");
    expect(html).toContain("Solaris");
    expect(html).toContain("12 GB");
    // No arr is configured in this test, so the free-space half of the line is
    // the honest "unknown" rather than a number nobody read.
    expect(html).toContain("Free space unknown");
    expect(html).toContain("Approve");
    expect(html).toContain("Decline");
  });

  it("is not drawn for anybody else", async () => {
    seedPending();
    sessionMock.mockResolvedValue(USER);

    const html = renderToStaticMarkup(await RequestsPage({ searchParams: Promise.resolve({}) }));

    expect(html).not.toContain("data-approval-queue");
    expect(html).not.toContain("Waiting for you");
    // The row is still theirs to see, wearing its waiting word.
    expect(html).toContain("Solaris");
    expect(html).toContain("Waiting for approval");
  });

  it("is absent when nothing is waiting", async () => {
    sessionMock.mockResolvedValue(ADMIN);

    const html = renderToStaticMarkup(await RequestsPage({ searchParams: Promise.resolve({}) }));

    expect(html).not.toContain("data-approval-queue");
  });

  it("renders joined sub-labels and stale freshness independently on RequestStatusChip", () => {
    const html = renderToStaticMarkup(
      createElement(RequestStatusChip, {
        status: "downloading",
        seasons: [2],
        progress: { percent: 45, etaSeconds: 600 },
        stale: true,
      }),
    );

    expect(html).toContain("Season 2 · ~10 minutes left");
    expect(html).toContain(STALE_FRESHNESS);
  });

  it("softens inert status chips as pills while keeping role=status", () => {
    for (const status of ["ready", "inArr", "pending", "cancelled", "declined"] as const) {
      const html = renderToStaticMarkup(createElement(RequestStatusChip, { status }));
      expect(html).toContain('role="status"');
      expect(html).toContain(`data-request-status="${status}"`);
      expect(html).toContain("rounded-full");
    }
  });

  it("widens /requests to max-w-5xl and notes when a ready row is waiting for Plex scan", async () => {
    const now = new Date();
    getDb()
      .insert(mediaCache)
      .values({
        tmdbId: 99,
        mediaType: "movie",
        payload: JSON.stringify({ tmdbId: 99, mediaType: "movie", title: "Arrival", posterPath: null, year: 2016 }),
        fetchedAt: now,
      })
      .run();
    getDb()
      .insert(request)
      .values({
        id: "r-ready",
        mediaType: "movie",
        tmdbId: 99,
        arrId: 10,
        status: "ready",
        statusCheckedAt: now,
        statusStale: false,
        lastError: null,
        requestedBy: null,
        origin: "asked",
        seasonScope: null,
        estimatedBytes: null,
        qualityProfileId: 1,
        decidedBy: null,
        decidedAt: null,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    sessionMock.mockResolvedValue(USER);
    const html = renderToStaticMarkup(await RequestsPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain("max-w-5xl");
    expect(html).toContain("Available in Radarr · waiting for Plex scan");
  });
});
