import { readSonarrSnapshot, type SonarrSnapshot } from "@/server/arr/library";
import {
  genreCounts,
  libraryCounts,
  listMediaServers,
  popularTitles,
  recentlyAdded,
  seriesNotInSonarr,
  type LibraryCounts,
  type MediaServerSummary,
  type PopularTitle,
  type RecentAddition,
  type UntrackedSeries,
} from "@/server/library";

/**
 * The media vault's view model.
 *
 * One function composes the library's reads and the Sonarr snapshot; the page
 * renders it and imports neither Drizzle nor a client. The split is the admin
 * overview's: this module owns the shape and the sentences' inputs, the library
 * module owns the aggregate SQL.
 */

const WEEK_MS = 7 * 86_400_000;
const GENRE_LIMIT = 8;
const ADDED_LIMIT = 6;

export type GenreRow = {
  genre: string;
  movie: number;
  tv: number;
  total: number;
};

export type MediaVault = {
  now: number;
  plex: MediaServerSummary | null;
  sonarr: SonarrSnapshot;
  counts: LibraryCounts;
  genres: GenreRow[];
  popular: PopularTitle[];
  /** Null when Sonarr has no snapshot yet: an empty table is not "all untracked". */
  untracked: { total: number; rows: UntrackedSeries[] } | null;
  recent: RecentAddition[];
};

/** Merge the per-kind genre counts into one list, biggest first. */
export function mergeGenres(
  rows: Array<{ genre: string; mediaType: "movie" | "tv"; count: number }>,
): GenreRow[] {
  const merged = new Map<string, { movie: number; tv: number }>();
  for (const row of rows) {
    const entry = merged.get(row.genre) ?? { movie: 0, tv: 0 };
    entry[row.mediaType] += row.count;
    merged.set(row.genre, entry);
  }

  return [...merged.entries()]
    .map(([genre, counts]) => ({
      genre,
      movie: counts.movie,
      tv: counts.tv,
      total: counts.movie + counts.tv,
    }))
    .sort((left, right) => right.total - left.total || left.genre.localeCompare(right.genre));
}

export function readMediaVault(now: number = Date.now()): MediaVault {
  const plex = listMediaServers().find((row) => row.kind === "plex") ?? null;
  const sonarr = readSonarrSnapshot(now, ADDED_LIMIT);
  const counts = libraryCounts(now);

  const genres = mergeGenres(genreCounts()).slice(0, GENRE_LIMIT);
  const popular = popularTitles(now - WEEK_MS, GENRE_LIMIT);
  const untracked =
    sonarr.configured && sonarr.integrationId !== null && sonarr.syncedAt !== null
      ? seriesNotInSonarr(sonarr.integrationId, GENRE_LIMIT)
      : null;
  const recent = recentlyAdded(ADDED_LIMIT);

  return { now, plex, sonarr, counts, genres, popular, untracked, recent };
}