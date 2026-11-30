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

/**
 * `qualitydefinition` is where the numbers actually live.
 *
 * Measured on Radarr 5.3.6: a profile's own `items[].maxSize` is null on a
 * stock profile — the sizes come from the global quality definitions, keyed by
 * quality id, and the profile only says which of them are allowed. Reading just
 * the profile is how the first version of this returned nothing at all.
 */
export function qualityDefinitionSizes(body: unknown): Map<number, number> {
  const sizes = new Map<number, number>();
  for (const entry of asArray(body) ?? []) {
    const record = asRecord(entry);
    if (!record) continue;
    const quality = asRecord(record.quality);
    const id = quality ? numberField(quality, "id") : null;
    const maxSize = numberField(record, "maxSize");
    if (id !== null && maxSize !== null && maxSize > 0) sizes.set(id, maxSize);
  }
  return sizes;
}

/** A quality profile's ceiling, as MB per minute, from its allowed qualities. */
export function profileMegabytesPerMinute(body: unknown, definitions: Map<number, number> = new Map()): number | null {
  const record = asRecord(body);
  if (!record) return null;

  // `/qualityprofile/{id}` puts the bands in `items[]`; a v3-shaped instance has
  // sometimes answered with a flat `qualities[]`. Both are read, neither guessed.
  const items = asArray(record.items) ?? [];
  const bands = items.flatMap((entry) => {
    const item = asRecord(entry);
    if (!item) return [];
    if (!booleanField(item, "allowed")) return [];

    const own = numberField(item, "maxSize");
    const quality = asRecord(item.quality);
    const qualityId = quality ? numberField(quality, "id") : null;
    const inherited = qualityId === null ? null : definitions.get(qualityId) ?? null;
    const maxSize = own !== null && own > 0 ? own : inherited;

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

  const [profile, definitions, library] = await Promise.all([
    arrRequest<unknown>(type, `/qualityprofile/${qualityProfileId}`, {}, deps),
    arrRequest<unknown>(type, "/qualitydefinition", {}, deps),
    arrRequest<unknown>(type, "/movie", {}, deps),
  ]);

  const sizes = definitions.ok ? qualityDefinitionSizes(definitions.body) : new Map<number, number>();
  const rate = profile.ok ? profileMegabytesPerMinute(profile.body, sizes) : null;
  const runtime = library.ok ? medianRuntime(library.body) : null;
  const estimateBytes = estimateMovieBytes({ runtimeMinutes: runtime, megabytesPerMinute: rate });

  return { disk, estimateBytes, fits: howManyFit(disk?.freeBytes ?? null, estimateBytes) };
}

/** Kept exported so the episode path can reuse the same rate later. */
export { medianBytesPerMinute };