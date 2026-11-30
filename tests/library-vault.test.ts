import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import {
  arrEpisode,
  arrSeries,
  integration,
  libraryEpisode,
  libraryGenre,
  libraryItem,
  libraryPlay,
  mediaServer,
} from "@/server/db/schema";
import {
  genreCounts,
  libraryCounts,
  listMediaServers,
  popularTitles,
  recentlyAdded,
  saveMediaServer,
  seriesNotInSonarr,
} from "@/server/library";
import { replaceLibrarySnapshot, replacePlayHistory } from "@/server/library/store";
import { saveIntegration } from "@/server/settings";

/**
 * The vault's reads, with no sockets. These are the aggregates the page renders:
 * how much there is, what genre it is, what was played and what Sonarr lacks.
 */

const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);
const HOUR = 3_600_000;
const DAY = 86_400_000;

function server(kind: "plex" | "jellyfin", secret = `${kind}-token`) {
  const result = saveMediaServer({
    kind,
    label: kind === "plex" ? "Plex" : "Jellyfin",
    baseUrl: `http://${kind}.test:32400`,
    secret,
  });
  if (!result.ok) throw new Error(result.error);
  const row = listMediaServers().find((entry) => entry.kind === kind);
  if (!row) throw new Error("server row missing after save");
  return row;
}

function sonarr() {
  const result = saveIntegration({
    type: "sonarr",
    label: "Sonarr",
    baseUrl: "http://sonarr.test:8989",
    secret: "sonarr-api-key",
  });
  if (!result.ok) throw new Error(result.error);
  return getDb().select().from(integration).all().find((row) => row.type === "sonarr")!;
}

function title(
  mediaType: "movie" | "tv",
  tmdbId: number,
  extra: Partial<{
    title: string;
    genres: string[];
    addedAt: Date | null;
  }> = {},
) {
  return {
    sourceItemId: String(tmdbId),
    mediaType,
    tmdbId,
    title: extra.title ?? `Title ${tmdbId}`,
    year: 2000,
    episodeCount: null,
    genres: extra.genres ?? [],
    addedAt: extra.addedAt ?? null,
  };
}

function play(sourceKey: string, mediaType: "movie" | "tv", tmdbId: number, viewedAt: number) {
  return { sourceKey, mediaType, tmdbId, viewedAt: new Date(viewedAt) };
}

beforeEach(() => {
  const db = getDb();
  db.delete(libraryPlay).run();
  db.delete(libraryGenre).run();
  db.delete(libraryEpisode).run();
  db.delete(libraryItem).run();
  db.delete(arrEpisode).run();
  db.delete(arrSeries).run();
  db.delete(integration).run();
  db.delete(mediaServer).run();
});

describe("the vault's counts", () => {
  it("counts films, series, episodes and the week's plays", () => {
    const plex = server("plex");
    replaceLibrarySnapshot(
      plex.id,
      [
        title("movie", 603, { genres: ["Sci-Fi"] }),
        title("tv", 1399, { genres: ["Drama"] }),
        title("tv", 1396, { genres: ["Drama"] }),
      ],
      NOW,
      [
        { showTmdbId: 1399, sourceItemId: "e1", seasonNumber: 1, episodeNumber: 1 },
        { showTmdbId: 1399, sourceItemId: "e2", seasonNumber: 1, episodeNumber: 2 },
      ],
    );
    replacePlayHistory(
      plex.id,
      [
        play("1", "movie", 603, NOW - HOUR),
        play("2", "tv", 1399, NOW - 2 * HOUR),
        play("3", "movie", 603, NOW - 10 * DAY),
      ],
      NOW,
    );

    expect(libraryCounts(NOW)).toEqual({ movies: 1, series: 2, episodes: 2, plays: 2 });
  });

  it("replaces the genre snapshot, so a removed tag stops counting", () => {
    const plex = server("plex");
    replaceLibrarySnapshot(plex.id, [title("movie", 603, { genres: ["Drama", "Crime"] })], NOW);
    replaceLibrarySnapshot(
      plex.id,
      [title("movie", 603, { genres: ["Crime"] })],
      NOW + 60_000,
    );

    expect(genreCounts()).toEqual([{ genre: "Crime", mediaType: "movie", count: 1 }]);
  });

  it("keeps one play per source key and replaces the retained window", () => {
    const plex = server("plex");
    replacePlayHistory(plex.id, [play("1", "movie", 603, NOW - HOUR)], NOW);
    replacePlayHistory(
      plex.id,
      [play("1", "movie", 603, NOW - HOUR), play("1", "movie", 603, NOW - HOUR)],
      NOW + 1_000,
    );

    expect(getDb().select().from(libraryPlay).all()).toHaveLength(1);

    replacePlayHistory(plex.id, [play("2", "movie", 603, NOW - 2 * HOUR)], NOW + 2_000);
    expect(getDb().select().from(libraryPlay).all().map((row) => row.sourceKey)).toEqual(["2"]);
  });
});

describe("popular this week", () => {
  it("orders by play count and names the title it can find", () => {
    const plex = server("plex");
    replaceLibrarySnapshot(
      plex.id,
      [title("movie", 603, { title: "The Matrix" }), title("tv", 1399, { title: "A Series" })],
      NOW,
    );
    replacePlayHistory(
      plex.id,
      [
        play("1", "tv", 1399, NOW - HOUR),
        play("2", "tv", 1399, NOW - 2 * HOUR),
        play("3", "tv", 1399, NOW - 3 * HOUR),
        play("4", "movie", 603, NOW - HOUR),
        play("5", "movie", 603, NOW - 2 * HOUR),
        play("6", "movie", 999, NOW - HOUR),
      ],
      NOW,
    );

    const rows = popularTitles(NOW - 7 * DAY, 5);

    expect(rows.map((row) => [row.mediaType, row.tmdbId, row.plays, row.title])).toEqual([
      ["tv", 1399, 3, "A Series"],
      ["movie", 603, 2, "The Matrix"],
      ["movie", 999, 1, null],
    ]);
  });
});

describe("recently added", () => {
  it("lists the newest titles once, even when two servers hold them", () => {
    const plex = server("plex");
    const jellyfin = server("jellyfin");
    replaceLibrarySnapshot(
      plex.id,
      [
        title("movie", 603, { addedAt: new Date(NOW - 3 * DAY) }),
        title("tv", 1399, { addedAt: new Date(NOW - DAY) }),
      ],
      NOW,
    );
    replaceLibrarySnapshot(
      jellyfin.id,
      [title("movie", 603, { addedAt: new Date(NOW - 2 * DAY) })],
      NOW,
    );

    const rows = recentlyAdded(6);
    expect(rows.map((row) => row.tmdbId)).toEqual([1399, 603]);
    expect(rows.map((row) => row.addedAt.getTime())).toEqual([NOW - DAY, NOW - 2 * DAY]);
  });

  it("omits titles Plex never stamped", () => {
    const plex = server("plex");
    replaceLibrarySnapshot(plex.id, [title("movie", 603)], NOW);
    expect(recentlyAdded(6)).toEqual([]);
  });
});

describe("in Plex, not in Sonarr", () => {
  it("compares by TMDB id and leaves tracked series out", () => {
    const plex = server("plex");
    const row = sonarr();
    replaceLibrarySnapshot(
      plex.id,
      [title("tv", 1399), title("tv", 1396), title("movie", 603)],
      NOW,
    );
    getDb()
      .insert(arrSeries)
      .values({
        id: "series-1",
        integrationId: row.id,
        tvdbId: 121361,
        tmdbId: 1399,
        title: "A Series",
        status: "continuing",
        year: 2011,
        network: "HBO",
        nextAiring: null,
        seenAt: new Date(NOW),
      })
      .run();

    const result = seriesNotInSonarr(row.id, 8);

    expect(result.total).toBe(1);
    expect(result.rows).toEqual([{ tmdbId: 1396, title: "Title 1396" }]);
  });

  it("says nothing is missing when every series is tracked", () => {
    const plex = server("plex");
    const row = sonarr();
    replaceLibrarySnapshot(plex.id, [title("tv", 1399)], NOW);
    getDb()
      .insert(arrSeries)
      .values({
        id: "series-1",
        integrationId: row.id,
        tvdbId: 121361,
        tmdbId: 1399,
        title: "A Series",
        status: "ended",
        year: 2011,
        network: "HBO",
        nextAiring: null,
        seenAt: new Date(NOW),
      })
      .run();

    expect(seriesNotInSonarr(row.id, 8)).toEqual({ total: 0, rows: [] });
  });
});
describe("removing a parent removes its vault rows", () => {
  it("cascades genres and plays when a media server is deleted", () => {
    const plex = server("plex");
    replaceLibrarySnapshot(plex.id, [title("movie", 603, { genres: ["Drama"] })], NOW);
    replacePlayHistory(plex.id, [play("1", "movie", 603, NOW - HOUR)], NOW);

    getDb().delete(mediaServer).run();

    expect(getDb().select().from(libraryGenre).all()).toHaveLength(0);
    expect(getDb().select().from(libraryPlay).all()).toHaveLength(0);
  });

  it("cascades series and episodes when the Sonarr row is deleted", () => {
    const row = sonarr();
    getDb()
      .insert(arrSeries)
      .values({
        id: "series-1",
        integrationId: row.id,
        tvdbId: 81797,
        tmdbId: 37854,
        title: "One Piece",
        status: "continuing",
        year: 1999,
        network: "Fuji TV",
        nextAiring: null,
        seenAt: new Date(NOW),
      })
      .run();
    getDb()
      .insert(arrEpisode)
      .values({
        id: "episode-1",
        integrationId: row.id,
        seriesTvdbId: 81797,
        seriesTmdbId: 37854,
        seriesTitle: "One Piece",
        seasonNumber: 1,
        episodeNumber: 4,
        title: "The Pirate King",
        airDate: new Date(NOW + DAY),
        seenAt: new Date(NOW),
      })
      .run();

    getDb().delete(integration).run();

    expect(getDb().select().from(arrSeries).all()).toHaveLength(0);
    expect(getDb().select().from(arrEpisode).all()).toHaveLength(0);
  });
});
