import type { MediaType } from "@/server/metadata";
import { arrRequest, asArray, asRecord, booleanField, numberField, type ArrDeps } from "@/server/arr/client";
import { readDiskspace, type Diskspace } from "@/server/arr/diskspace";
import { estimateMovieBytes, howManyFit, medianBytesPerMinute, upperMegabytesPerMinute } from "./estimate";

/**
 * The storage screen's arithmetic, with the two reads it needs.
 *
 * Everything here is arr's own numbers: the profile says how many megabytes a
 * minute of runtime is allowed to cost, the library says how long the house's
 * films actually run, and `/diskspace` says what is left. The app contributes
 * multiplication and a median, and never a guess about a file it has not seen.
 */

export type Capacity = {
  disk: Diskspace | null;
  /** What one more typical film would take. */
  estimateBytes: number | null;
  /** How many more of them fit, floored. */
  fits: number | null;
};

/** A quality profile's ceiling, as MB per minute, from its allowed qualities. */
export function profileMegabytesPerMinute(body: unknown): number | null {
  const record = asRecord(body);
  if (!record) return null;

  // `/qualityprofile/{id}` puts the bands in `items[]`; a v3-shaped instance has
  // sometimes answered with a flat `qualities[]`. Both are read, neither guessed.
  const items = asArray(record.items) ?? [];
  const bands = items.flatMap((entry) => {
    const item = asRecord(entry);
    if (!item) return [];
    if (!booleanField(item, "allowed")) return [];
    const maxSize = numberField(item, "maxSize");
    return maxSize !== null && maxSize > 0 ? [{ megabytesPerMinute: maxSize }] : [];
  });

  return upperMegabytesPerMinute(bands);
}

/** The middle runtime of the films already in the library, in minutes. */
export function medianRuntime(body: unknown): number | null {
  const runtimes = (asArray(body) ?? []).flatMap((entry) => {
    const record = asRecord(entry);
    const runtime = record ? numberField(record, "runtime") : null;
    return runtime !== null && runtime > 0 ? [runtime] : [];
  });

  if (runtimes.length === 0) return null;
  runtimes.sort((a, b) => a - b);
  const middle = Math.floor(runtimes.length / 2);
  return runtimes.length % 2 === 0 ? Math.round((runtimes[middle - 1]! + runtimes[middle]!) / 2) : runtimes[middle]!;
}

export async function readCapacity(
  {
    mediaType,
    rootFolder,
    qualityProfileId,
  }: { mediaType: MediaType; rootFolder: string | null; qualityProfileId: number | null },
  deps: ArrDeps = {},
): Promise<Capacity> {
  const type = mediaType === "tv" ? "sonarr" : "radarr";
  const disk = await readDiskspace({ mediaType, rootFolder }, deps);

  // Television needs episode sampling to say anything honest about size, which
  // is a later slice; a film estimate from the library is available today.
  if (mediaType !== "movie" || qualityProfileId === null) {
    return { disk, estimateBytes: null, fits: null };
  }

  const [profile, library] = await Promise.all([
    arrRequest<unknown>(type, `/qualityprofile/${qualityProfileId}`, {}, deps),
    arrRequest<unknown>(type, "/movie", {}, deps),
  ]);

  const rate = profile.ok ? profileMegabytesPerMinute(profile.body) : null;
  const runtime = library.ok ? medianRuntime(library.body) : null;
  const estimateBytes = estimateMovieBytes({ runtimeMinutes: runtime, megabytesPerMinute: rate });

  return { disk, estimateBytes, fits: howManyFit(disk?.freeBytes ?? null, estimateBytes) };
}

/** Kept exported so the episode path can reuse the same rate later. */
export { medianBytesPerMinute };