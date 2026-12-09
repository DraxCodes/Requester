import type { MediaType } from "@/server/metadata";
import { arrRequest, asArray, asRecord, booleanField, numberField, type ArrDeps } from "@/server/arr/client";
import { readDiskspace, type Diskspace } from "@/server/arr/diskspace";
import { estimateMovieBytes, howManyFit, medianBytesPerMinute, upperMegabytesPerMinute } from "./estimate";
import { readStorageFloorBytes } from "./floor";
import { planAsk } from "./plan";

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

/** One alternative profile, with what this same title would cost in it. */
export type QualityOption = {
  qualityProfileId: number;
  name: string;
  megabytesPerMinute: number;
  estimateBytes: number;
};

/**
 * The same ask in a cheaper profile.
 *
 * "Lesser" is not a judgement about names — it is the profile's own ceiling
 * being strictly lower than the one the admin chose, measured in arr's own
 * megabytes-per-minute. Anything equal or higher is not an offer: asking
 * "would you like it in 4K instead?" when the person is already out of room is
 * the opposite of help. Profiles with no readable ceiling are left out rather
 * than guessed at, and the list is capped because three is already a choice and
 * five is a menu.
 */
export function lesserQualityOptions(
  body: unknown,
  definitions: Map<number, number>,
  {
    runtimeMinutes,
    selectedRate,
    selectedId,
    limit = 3,
  }: { runtimeMinutes: number | null; selectedRate: number | null; selectedId: number | null; limit?: number },
): QualityOption[] {
  if (selectedRate === null || selectedRate <= 0) return [];
  if (runtimeMinutes === null || runtimeMinutes <= 0) return [];

  const options = (asArray(body) ?? []).flatMap((entry) => {
    const record = asRecord(entry);
    if (!record) return [];

    const id = numberField(record, "id");
    const name = typeof record.name === "string" ? record.name.trim() : "";
    if (id === null || id === selectedId || !name) return [];

    const rate = profileMegabytesPerMinute(record, definitions);
    if (rate === null || rate <= 0 || rate >= selectedRate) return [];

    const estimateBytes = estimateMovieBytes({ runtimeMinutes, megabytesPerMinute: rate });
    if (estimateBytes === null) return [];

    return [{ qualityProfileId: id, name, megabytesPerMinute: rate, estimateBytes }];
  });

  return options.sort((a, b) => a.estimateBytes - b.estimateBytes).slice(0, limit);
}

/**
 * What an ask would cost, and whether it takes the disk under the floor.
 *
 * Only films, because only films have an estimate: a series needs episode
 * sampling that does not exist yet, and a warning built on a made-up episode
 * count would be worse than no warning at all. Every read here is arr's own —
 * `/diskspace` for the room, `/qualitydefinition` and `/qualityprofile` for the
 * size bands, `/movie` for the household's typical runtime when the title's own
 * runtime is not known yet.
 *
 * Null means "no warning to give", and that covers five different situations on
 * purpose: not a film, the admin switched it off, no disk answered, no
 * estimate, or the ask fits. None of them should stop a request.
 */
export type AskWarning = {
  estimateBytes: number;
  freeBytes: number;
  freeAfterBytes: number;
  floorBytes: number;
  /** The path arr reported, so the sentence can name the disk it means. */
  path: string;
  lessers: QualityOption[];
  /** The same ask would also wait for an admin. */
  needsApproval?: boolean;
};

/**
 * Everything one ask's numbers are, before anybody decides what to do with them.
 *
 * Separate from the warning because two callers need different halves of it: the
 * floor wants only "does this breach the floor", and the approval gate wants the
 * estimate whether or not it does. Reading once and deciding twice is what keeps
 * the two gates from disagreeing about the same ask.
 */
export type AskFacts = {
  estimateBytes: number;
  freeBytes: number;
  /** Free space after the ask, as a ceiling; null when a number was missing. */
  freeAfterBytes: number | null;
  floorBytes: number | null;
  path: string;
  lessers: QualityOption[];
  /** True only when a floor is set and this ask would cross it. */
  blocks: boolean;
};

export async function readAskFacts(
  {
    mediaType,
    rootFolder,
    qualityProfileId,
    runtimeMinutes = null,
  }: {
    mediaType: MediaType;
    rootFolder: string | null;
    qualityProfileId: number | null;
    runtimeMinutes?: number | null;
  },
  deps: ArrDeps = {},
): Promise<AskFacts | null> {
  if (mediaType !== "movie" || qualityProfileId === null) return null;

  const disk = await readDiskspace({ mediaType, rootFolder }, deps);
  if (!disk) return null;

  const [profiles, definitions] = await Promise.all([
    arrRequest<unknown>("radarr", "/qualityprofile", {}, deps),
    arrRequest<unknown>("radarr", "/qualitydefinition", {}, deps),
  ]);
  if (!profiles.ok) return null;

  const sizes = definitions.ok ? qualityDefinitionSizes(definitions.body) : new Map<number, number>();
  const chosen = (asArray(profiles.body) ?? []).flatMap((entry) => {
    const record = asRecord(entry);
    return record && numberField(record, "id") === qualityProfileId ? [record] : [];
  })[0];

  const rate = chosen ? profileMegabytesPerMinute(chosen, sizes) : null;
  if (rate === null) return null;

  // The film's own runtime when browse already cached it, otherwise what the
  // household's films usually run — the same median the storage screen uses.
  let runtime = runtimeMinutes;
  if (runtime === null || runtime <= 0) {
    const library = await arrRequest<unknown>("radarr", "/movie", {}, deps);
    runtime = library.ok ? medianRuntime(library.body) : null;
  }

  const estimateBytes = estimateMovieBytes({ runtimeMinutes: runtime, megabytesPerMinute: rate });
  if (estimateBytes === null) return null;

  const floorBytes = readStorageFloorBytes();
  const plan = planAsk({ freeBytes: disk.freeBytes, estimateBytes, floorBytes });

  return {
    estimateBytes,
    freeBytes: disk.freeBytes,
    freeAfterBytes: plan?.freeAfterBytes ?? null,
    floorBytes,
    path: disk.path,
    lessers: lesserQualityOptions(profiles.body, sizes, {
      runtimeMinutes: runtime,
      selectedRate: rate,
      selectedId: qualityProfileId,
    }),
    blocks: plan?.blocks ?? false,
  };
}

/** The warning, when there is one to give: the floor is set and this ask crosses it. */
export function warningFromFacts(facts: AskFacts | null, needsApproval = false): AskWarning | null {
  if (!facts || !facts.blocks || facts.floorBytes === null || facts.freeAfterBytes === null) return null;

  return {
    estimateBytes: facts.estimateBytes,
    freeBytes: facts.freeBytes,
    freeAfterBytes: facts.freeAfterBytes,
    floorBytes: facts.floorBytes,
    path: facts.path,
    lessers: facts.lessers,
    ...(needsApproval ? { needsApproval: true } : {}),
  };
}

export async function readAskWarning(
  {
    mediaType,
    rootFolder,
    qualityProfileId,
    runtimeMinutes = null,
  }: {
    mediaType: MediaType;
    rootFolder: string | null;
    qualityProfileId: number | null;
    runtimeMinutes?: number | null;
  },
  deps: ArrDeps = {},
): Promise<AskWarning | null> {
  // With the floor switched off there is no warning to give, so arr is not
  // asked at all. The approval gate reads its own facts and is unaffected.
  if (readStorageFloorBytes() === null) return null;
  return warningFromFacts(await readAskFacts({ mediaType, rootFolder, qualityProfileId, runtimeMinutes }, deps));
}