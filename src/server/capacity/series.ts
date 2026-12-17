import { medianBytesPerMinute } from "./estimate";

/**
 * Series size, measured the only way this app is allowed to measure it.
 *
 * A film has one runtime, so its estimate is the profile's ceiling times that
 * runtime. A series has an episode count and an episode length, and the honest
 * rate is not the profile's ceiling but what the household's own files actually
 * cost per minute. So this asks Sonarr for what is already on disk, keeps the
 * shows that run about as long as the one being asked for, and takes the middle
 * rate — the same median the storage screen uses for films.
 *
 * No sockets and no database here: the caller reads Sonarr, these functions are
 * the arithmetic, and every unknown returns null rather than a guess.
 */

export type SeriesLibraryEntry = {
  /** Sonarr's own `runtime`, minutes per episode. */
  runtimeMinutes: number | null;
  /** `statistics.sizeOnDisk`, bytes. */
  sizeOnDiskBytes: number | null;
  /** `statistics.episodeFileCount`, files on disk. */
  episodeFileCount: number | null;
  /** `added`, epoch ms. The newest shows describe how the house grabs now. */
  addedAt: number | null;
};

/** A season from a Sonarr lookup result, as far as counting episodes needs it. */
export type DraftSeason = {
  seasonNumber: number;
  totalEpisodeCount: number | null;
  episodeCount: number | null;
};

/**
 * One show's average episode, as bytes per minute.
 *
 * `sizeOnDisk / episodeFileCount` is the average episode, and dividing by the
 * show's runtime gives a rate comparable across shows. Null when the show has
 * never downloaded anything: a series with no files is not evidence.
 */
export function seriesBytesPerMinute(entry: SeriesLibraryEntry): number | null {
  const { runtimeMinutes, sizeOnDiskBytes, episodeFileCount } = entry;
  if (runtimeMinutes === null || runtimeMinutes <= 0) return null;
  if (sizeOnDiskBytes === null || sizeOnDiskBytes <= 0) return null;
  if (episodeFileCount === null || episodeFileCount <= 0) return null;

  const averageEpisodeBytes = sizeOnDiskBytes / episodeFileCount;
  const rate = averageEpisodeBytes / runtimeMinutes;
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}

/**
 * The household's rate for shows of about this length.
 *
 * "About" is ±25%: a 22-minute sitcom is not evidence for a 60-minute drama, but
 * two 55-minute shows are. The newest `limit` comparable shows are used because
 * a library holds years of different encode decisions, and the recent ones are
 * the ones the house actually grabs now.
 */
export function sampledBytesPerMinute(
  entries: readonly SeriesLibraryEntry[],
  {
    runtimeMinutes,
    tolerance = 0.25,
    limit = 12,
  }: { runtimeMinutes: number | null; tolerance?: number; limit?: number },
): number | null {
  if (runtimeMinutes === null || !Number.isFinite(runtimeMinutes) || runtimeMinutes <= 0) return null;
  if (limit <= 0) return null;

  const comparable = entries
    .filter((entry) => {
      if (entry.runtimeMinutes === null || entry.runtimeMinutes <= 0) return false;
      return Math.abs(entry.runtimeMinutes - runtimeMinutes) <= runtimeMinutes * tolerance;
    })
    .sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0))
    .slice(0, limit);

  // Each show contributes its average episode as one sample, so a 200-episode
  // show cannot outweigh an eight-episode one.
  const samples = comparable.flatMap((entry) => {
    const rate = seriesBytesPerMinute(entry);
    if (rate === null) return [];
    return [{ sizeBytes: rate * entry.runtimeMinutes!, runtimeMinutes: entry.runtimeMinutes! }];
  });

  return medianBytesPerMinute(samples);
}

/**
 * How many episodes the asked-for scope actually is.
 *
 * Whole series is every season except specials (season 0), which are not what a
 * person means by "I want the show". A season scope is exactly those seasons.
 * Null when any counted season has no episode count, because a sum of the
 * seasons that answered is a number that looks complete and is not.
 */
export function requestedEpisodeCount(
  seasons: readonly DraftSeason[] | null | undefined,
  scope: readonly number[] | null,
): number | null {
  if (!seasons || seasons.length === 0) return null;

  const wanted = seasons.filter((season) => {
    if (scope === null) return season.seasonNumber !== 0;
    return scope.includes(season.seasonNumber);
  });
  if (wanted.length === 0) return null;

  let total = 0;
  let counted = 0;
  for (const season of wanted) {
    // Announced 0-episode seasons (e.g. a newly renewed season) are skipped
    // rather than returning null for the whole show when other seasons have episodes.
    if (season.totalEpisodeCount === 0 && (season.episodeCount === null || season.episodeCount === 0)) {
      continue;
    }
    const count =
      season.totalEpisodeCount !== null && season.totalEpisodeCount > 0
        ? season.totalEpisodeCount
        : season.episodeCount !== null && season.episodeCount > 0
          ? season.episodeCount
          : null;
    if (count === null) return null;
    total += count;
    counted += 1;
  }

  return counted > 0 ? total : null;
}