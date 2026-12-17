import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { getDb } from "@/server/db";
import { libraryItem, mediaCache, mediaServer } from "@/server/db/schema";

// The page is a server component. `after()` needs a request scope the renderer
// does not provide, so it is a no-op here: this test is about what the first
// paint draws, and the fill is the seam's own test (`recent-rail.test.ts`).
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/server/auth/session", async () => {
  const actual = await vi.importActual<typeof import("@/server/auth/session")>(
    "@/server/auth/session",
  );
  return { ...actual, getSessionUser: vi.fn() };
});

import { getSessionUser } from "@/server/auth/session";
import { listMediaServers, saveMediaServer } from "@/server/library";
import { replaceLibrarySnapshot } from "@/server/library/store";
import ShelfPage from "@/app/(app)/page";

const sessionMock = vi.mocked(getSessionUser);

/**
 * The shelf, as a surface.
 *
 * The rail's read is tested through the seam; this is the one thing that test
 * cannot see: that the page actually draws "Just added", first, and that it
 * takes the filter and the search with it.
 */

const USER = { id: "u1", name: "Drax", email: "d@example.test", role: "user" as const };
const NOW = Date.UTC(2026, 11, 14, 12, 0, 0);
const DAY = 86_400_000;

function seedServer() {
  const result = saveMediaServer({
    kind: "plex",
    label: "Plex",
    baseUrl: "http://plex.test:32400",
    secret: "plex-token",
  });
  if (!result.ok) throw new Error(result.error);
  const [saved] = listMediaServers();
  if (!saved) throw new Error("server row missing after save");
  return saved;
}

function seedTitle(
  serverId: string,
  mediaType: "movie" | "tv",
  tmdbId: number,
  title: string,
  addedAt: Date,
) {
  replaceLibrarySnapshot(
    serverId,
    [
      {
        sourceItemId: String(tmdbId),
        mediaType,
        tmdbId,
        title,
        year: 2001,
        episodeCount: null,
        genres: [],
        addedAt,
      },
    ],
    NOW,
  );
}

function render(params: { q?: string; type?: string } = {}) {
  return ShelfPage({ searchParams: Promise.resolve(params) }).then(renderToStaticMarkup);
}

beforeEach(() => {
  getDb().delete(libraryItem).run();
  getDb().delete(mediaServer).run();
  getDb().delete(mediaCache).run();
  sessionMock.mockResolvedValue(USER);
});

describe("the shelf's just-added rail", () => {
  it("is drawn first, with the newest arrival in it", async () => {
    const plex = seedServer();
    seedTitle(plex.id, "movie", 601, "Arrived Earlier", new Date(NOW - 4 * DAY));
    seedTitle(plex.id, "movie", 602, "Arrived Last Night", new Date(NOW - DAY));

    const html = await render();

    expect(html).toContain("Just added");
    expect(html).toContain("Arrived Last Night");
    // The rail comes before TMDB's sections in the document, which is what
    // "first" means on a page with no client JavaScript.
    const firstRail = html.match(/data-rail-section="([^"]+)"/);
    expect(firstRail?.[1]).toBe("recent");
  });

  it("is absent when no media server is saved", async () => {
    const html = await render();

    expect(html).not.toContain("Just added");
    expect(html).not.toContain('data-rail-section="recent"');
  });

  it("is absent when the server has never reported an added date", async () => {
    const plex = seedServer();
    replaceLibrarySnapshot(
      plex.id,
      [
        {
          sourceItemId: "700",
          mediaType: "movie",
          tmdbId: 700,
          title: "Undated",
          year: 2001,
          episodeCount: null,
          genres: [],
          addedAt: null,
        },
      ],
      NOW,
    );

    const html = await render();

    // The shelf's rule for every rail: an empty list leaves the page rather
    // than standing there apologising. The vault still names this state.
    expect(html).not.toContain("Just added");
  });

  it("takes the type filter with it", async () => {
    const plex = seedServer();
    seedTitle(plex.id, "movie", 801, "A Film", new Date(NOW - DAY));
    seedTitle(plex.id, "tv", 802, "A Series", new Date(NOW - 2 * DAY));

    const films = await render({ type: "films" });
    const series = await render({ type: "series" });

    // With one side of the library filtered out entirely and the other matching,
    // the rail is the filter's answer rather than a second place films appear.
    expect(films).not.toContain("A Series");
    expect(series).toContain("A Series");
    expect(series).not.toContain("A Film");
  });

  it("leaves the page when the search does not reach it", async () => {
    const plex = seedServer();
    seedTitle(plex.id, "movie", 901, "Held Title", new Date(NOW - DAY));

    const html = await render({ q: "zzzz" });

    expect(html).not.toContain("Just added");
    expect(html).toContain("Nothing matches");
  });

  it("keeps the type filter and integrations CTA when only Just added is available", async () => {
    sessionMock.mockResolvedValue({ ...USER, role: "admin" });
    const plex = seedServer();
    seedTitle(plex.id, "movie", 902, "Local Arrival", new Date(NOW - DAY));

    const html = await render();

    expect(html).toContain("Just added");
    expect(html).toContain("Recently added to your library");
    expect(html).not.toContain("Popular on TMDB this week");
    expect(html).toContain('aria-label="Filter by type"');
    expect(html).toContain("Open integrations");
  });
});
