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
import { mergeGenres, readMediaVault } from "@/server/admin/vault";
import { listMediaServers, saveMediaServer } from "@/server/library";
import { replaceLibrarySnapshot } from "@/server/library/store";

/**
 * The vault's view model: the merge the page draws and the empty state it must
 * tell the truth about. Nothing here opens a socket.
 */

const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);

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

describe("merging the genre counts", () => {
  it("adds the two kinds into one row and sorts by the total", () => {
    const rows = mergeGenres([
      { genre: "Drama", mediaType: "movie", count: 2 },
      { genre: "Drama", mediaType: "tv", count: 3 },
      { genre: "Crime", mediaType: "movie", count: 2 },
      { genre: "Comedy", mediaType: "tv", count: 1 },
    ]);

    expect(rows).toEqual([
      { genre: "Drama", movie: 2, tv: 3, total: 5 },
      { genre: "Crime", movie: 2, tv: 0, total: 2 },
      { genre: "Comedy", movie: 0, tv: 1, total: 1 },
    ]);
  });

  it("breaks a tie by name so the order is stable", () => {
    const rows = mergeGenres([
      { genre: "Thriller", mediaType: "movie", count: 2 },
      { genre: "Action", mediaType: "tv", count: 2 },
    ]);

    expect(rows.map((row) => row.genre)).toEqual(["Action", "Thriller"]);
  });
});

describe("reading the vault", () => {
  it("answers zeros and no comparison when nothing is configured", () => {
    const vault = readMediaVault(NOW);

    expect(vault.plex).toBeNull();
    expect(vault.sonarr.configured).toBe(false);
    expect(vault.counts).toEqual({ movies: 0, series: 0, episodes: 0, plays: 0 });
    expect(vault.genres).toEqual([]);
    expect(vault.popular).toEqual([]);
    expect(vault.recent).toEqual([]);
    // An empty comparison would call every series untracked.
    expect(vault.untracked).toBeNull();
  });

  it("leaves the comparison null until Sonarr has a snapshot", () => {
    const result = saveMediaServer({
      kind: "plex",
      label: "Plex",
      baseUrl: "http://plex.test:32400",
      secret: "plex-token",
    });
    if (!result.ok) throw new Error(result.error);
    const plex = listMediaServers()[0]!;

    replaceLibrarySnapshot(
      plex.id,
      [
        {
          sourceItemId: "1396",
          mediaType: "tv",
          tmdbId: 1396,
          title: "Breaking Bad",
          year: 2008,
          episodeCount: 62,
          genres: ["Drama"],
          addedAt: new Date(NOW - 86_400_000),
        },
      ],
      NOW,
    );

    const vault = readMediaVault(NOW);
    expect(vault.counts.series).toBe(1);
    expect(vault.genres).toEqual([{ genre: "Drama", movie: 0, tv: 1, total: 1 }]);
    expect(vault.recent).toHaveLength(1);
    expect(vault.untracked).toBeNull();
  });
});