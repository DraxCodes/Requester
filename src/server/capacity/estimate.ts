/**
 * "Will this film fit?" — arithmetic, kept away from the wires.
 *
 * The estimate is deliberately an estimate: arr knows a quality profile's
 * maximum size *per minute of runtime*, which is the only number either app
 * publishes that means "how big will this be". Multiplying it by the runtime
 * gives an upper bound rather than a promise, and every screen that shows it
 * says "≈".
 *
 * Nothing here reads a database or opens a socket: the callers do that, and
 * these functions are the part that can be wrong in a reviewable way.
 */

export type QualityBand = {
  /** MB per minute of runtime, arr's own `maxSize` for an allowed quality. */
  megabytesPerMinute: number;
};

export type EpisodeSample = {
  /** File size in bytes. */
  sizeBytes: number;
  /** Episode runtime in minutes; a zero or missing runtime is not a sample. */
  runtimeMinutes: number;
};

const BYTES_PER_MB = 1024 * 1024;

/** The largest allowed quality is what a request will be allowed to grab. */
export function upperMegabytesPerMinute(bands: readonly QualityBand[]): number | null {
  const values = bands.map((band) => band.megabytesPerMinute).filter((value) => Number.isFinite(value) && value > 0);
  return values.length > 0 ? Math.max(...values) : null;
}

/**
 * A film's likely size. The cap is the profile's own ceiling when it has one —
 * the household's "10 GB max" is a real number in arr, not a wish.
 */
export function estimateMovieBytes({
  runtimeMinutes,
  megabytesPerMinute,
  capBytes = null,
}: {
  runtimeMinutes: number | null;
  megabytesPerMinute: number | null;
  capBytes?: number | null;
}): number | null {
  if (capBytes !== null && Number.isFinite(capBytes) && capBytes > 0) return Math.round(capBytes);
  if (runtimeMinutes === null || runtimeMinutes <= 0) return null;
  if (megabytesPerMinute === null || megabytesPerMinute <= 0) return null;
  return Math.round(runtimeMinutes * megabytesPerMinute * BYTES_PER_MB);
}

/**
 * The middle bytes-per-minute of episodes already on disk.
 *
 * A median rather than a mean: one three-hour finale or one badly encoded file
 * should not move the estimate for a whole series. Samples with no runtime are
 * dropped, because dividing by a guess is how a number becomes a lie.
 */
export function medianBytesPerMinute(samples: readonly EpisodeSample[]): number | null {
  const rates = samples
    .filter((sample) => sample.runtimeMinutes > 0 && Number.isFinite(sample.sizeBytes) && sample.sizeBytes > 0)
    .map((sample) => sample.sizeBytes / sample.runtimeMinutes)
    .sort((a, b) => a - b);

  if (rates.length === 0) return null;
  const middle = Math.floor(rates.length / 2);
  return rates.length % 2 === 0 ? (rates[middle - 1]! + rates[middle]!) / 2 : rates[middle]!;
}

/** A season or a run of episodes, from the household's own bytes-per-minute. */
export function estimateEpisodesBytes({
  episodes,
  runtimeMinutes = 45,
  bytesPerMinute,
}: {
  episodes: number;
  /** An average episode length when the season's own is unknown. */
  runtimeMinutes?: number;
  bytesPerMinute: number | null;
}): number | null {
  if (bytesPerMinute === null || bytesPerMinute <= 0) return null;
  if (episodes <= 0 || runtimeMinutes <= 0) return null;
  return Math.round(episodes * runtimeMinutes * bytesPerMinute);
}

/** "≈ 9 GB" — the tilde is the point, so it is part of the function. */
export function approximate(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes <= 0) return "unknown size";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = value >= 10 ? Math.round(value) : Math.round(value * 10) / 10;
  return `≈ ${rounded} ${units[unit]}`;
}

/** How many like this fit, floored — "room for 5 more" is not "room for 5.7". */
export function howManyFit(freeBytes: number | null, eachBytes: number | null): number | null {
  if (freeBytes === null || eachBytes === null || eachBytes <= 0 || freeBytes <= 0) return null;
  return Math.floor(freeBytes / eachBytes);
}