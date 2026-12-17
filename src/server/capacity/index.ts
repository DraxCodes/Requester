import type { MediaType } from "@/server/metadata";
import { arrRequest, asArray, asRecord, booleanField, numberField, type ArrDeps } from "@/server/arr/client";
import { readDiskspace, type Diskspace } from "@/server/arr/diskspace";
import { estimateMovieBytes, estimateEpisodesBytes, howManyFit, medianBytesPerMinute, upperMegabytesPerMinute } from "./estimate";
import { requestedEpisodeCount, sampledBytesPerMinute, type DraftSeason, type SeriesLibraryEntry } from "./series";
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
    if (id === null) continue;
    const maxSize = numberField(record, "maxSize");
    if (maxSize !== null && maxSize > 0) {
      sizes.set(id, maxSize);
    } else if (record.maxSize === 0 || record.maxSize === null) {
      // Arr uses 0 or null on a quality definition to mean "unlimited".
      // Record Infinity explicitly so profiles allowing it are not underestimated.
      sizes.set(id, Number.POSITIVE_INFINITY);
    }
  }
  return sizes;
}

/** A quality profile's ceiling, as MB per minute, from its allowed qualities. */
export function profileMegabytesPerMinute(body: unknown, definitions: Map<number, number> = new Map()): number | null {
  const record = asRecord(body);
  if (!record) return null;

  const bands: { megabytesPerMinute: number }[] = [];
  let unlimited = false;

  function visit(entries: readonly unknown[], inheritedAllowed: boolean): void {
    for (const entry of entries) {
      if (unlimited) return;
      const item = asRecord(entry);
      if (!item) continue;

      const allowed = inheritedAllowed || booleanField(item, "allowed");
      const children = asArray(item.items);
      if (children && children.length > 0) {
        // Quality group (e.g. "WEB 1080p"): if the group itself is allowed,
        // every child quality inside the group is allowed by arr.
        if (allowed) visit(children, true);
        continue;
      }

      if (!allowed) continue;

      const own = numberField(item, "maxSize");
      if (own === 0) {
        unlimited = true;
        return;
      }
      if (own !== null && own > 0) {
        bands.push({ megabytesPerMinute: own });
        continue;
      }

      const quality = asRecord(item.quality);
      const qualityId = quality ? numberField(quality, "id") : null;
      const inherited = qualityId === null ? null : definitions.get(qualityId) ?? null;
      if (inherited === Number.POSITIVE_INFINITY) {
        unlimited = true;
        return;
      }
      if (inherited !== null && inherited > 0) {
        bands.push({ megabytesPerMinute: inherited });
      }
    }
  }

  visit(asArray(record.items) ?? [], false);
  if (unlimited) return null;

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

  // Without a disk reading (or for series / unset profile) there is nothing to divide.
  if (!disk || mediaType !== "movie" || qualityProfileId === null) {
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
    episodes = null,
    selectedBytesPerMinute = null,
    limit = 3,
  }: {
    runtimeMinutes: number | null;
    selectedRate: number | null;
    selectedId: number | null;
    /** Episode count when this is a series ask; null for a film. */
    episodes?: number | null;
    /** Effective bytes/min of the selected profile (e.g. sampled TV rate), so lesser options scale consistently. */
    selectedBytesPerMinute?: number | null;
    limit?: number;
  },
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

    const tvBytesPerMinute =
      selectedBytesPerMinute !== null && selectedBytesPerMinute > 0
        ? selectedBytesPerMinute * (rate / selectedRate)
        : rate * 1024 * 1024;
    const estimateBytes =
      episodes !== null && episodes > 0
        ? estimateEpisodesBytes({ episodes, runtimeMinutes: runtimeMinutes ?? 0, bytesPerMinute: tvBytesPerMinute })
        : estimateMovieBytes({ runtimeMinutes, megabytesPerMinute: rate });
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
  freeBytes: number | null;
  /** Free space after the ask, as a ceiling; null when a number was missing. */
  freeAfterBytes: number | null;
  floorBytes: number | null;
  path: string | null;
  lessers: QualityOption[];
  /** True only when a floor is set and this ask would cross it. */
  blocks: boolean;
  /**
   * True when `qualityProfileId` matches `baselineQualityProfileId` or is one
   * of its computed `lesserQualityOptions`. Used to enforce non-admin profile safety.
   */
  allowedByBaseline?: boolean;
};

/**
 * Sonarr's `/series` list, reduced to what an estimate needs.
 *
 * Field names are the resource's own: `runtime` on the series, and
 * `statistics.sizeOnDisk` / `statistics.episodeFileCount` inside it — the same
 * two numbers `readSeries` already trusts for "has every episode a file". A
 * missing `statistics` is a series with nothing on disk, not an error.
 */
export function seriesLibraryEntries(body: unknown): SeriesLibraryEntry[] {
  return (asArray(body) ?? []).flatMap((raw) => {
    const record = asRecord(raw);
    if (!record) return [];

    const statistics = asRecord(record.statistics);
    const added = typeof record.added === "string" ? Date.parse(record.added) : null;

    return [
      {
        runtimeMinutes: numberField(record, "runtime"),
        sizeOnDiskBytes: statistics ? numberField(statistics, "sizeOnDisk") : null,
        episodeFileCount: statistics ? numberField(statistics, "episodeFileCount") : null,
        addedAt: added !== null && Number.isFinite(added) ? added : null,
      },
    ];
  });
}

/**
 * The lookup draft's seasons, as the episode counter needs them.
 *
 * A Sonarr lookup result carries a `statistics` block per season; a draft that
 * does not (an `arr` read that trimmed it) is "unknown", which the counter turns
 * into no estimate rather than a guess at episode counts.
 */
export function draftSeasons(draft: Record<string, unknown> | null | undefined): DraftSeason[] | null {
  if (!draft) return null;
  const seasons = asArray(draft.seasons);
  if (!seasons) return null;

  return seasons.flatMap((raw) => {
    const record = asRecord(raw);
    if (!record) return [];
    const seasonNumber = numberField(record, "seasonNumber");
    if (seasonNumber === null) return [];

    const statistics = asRecord(record.statistics);
    return [
      {
        seasonNumber,
        totalEpisodeCount: statistics ? numberField(statistics, "totalEpisodeCount") : null,
        episodeCount: statistics ? numberField(statistics, "episodeCount") : null,
      },
    ];
  });
}

/** Every episode the asked-for scope names, or null when the draft cannot say. */
export function episodesForScope(
  draft: Record<string, unknown> | null | undefined,
  scope: readonly number[] | null,
): number | null {
  return requestedEpisodeCount(draftSeasons(draft), scope);
}

export async function readAskFacts(
  {
    mediaType,
    rootFolder,
    qualityProfileId,
    baselineQualityProfileId = qualityProfileId,
    runtimeMinutes = null,
    episodes = null,
  }: {
    mediaType: MediaType;
    rootFolder: string | null;
    qualityProfileId: number | null;
    /** The integration's default profile, for scaling sampled TV rates and verifying non-admin overrides. */
    baselineQualityProfileId?: number | null;
    runtimeMinutes?: number | null;
    /** Episodes in scope, for a series ask. Null or zero means nothing to size. */
    episodes?: number | null;
  },
  deps: ArrDeps = {},
): Promise<AskFacts | null> {
  if (qualityProfileId === null) return null;
  // A series with no episode count cannot be priced at all: there is no
  // per-episode number to multiply, and a guessed count would be a lie with a
  // tilde in front of it.
  if (mediaType === "tv" && (episodes === null || episodes <= 0)) return null;

  const type = mediaType === "tv" ? "sonarr" : "radarr";

  // Read diskspace alongside profiles/definitions; if `/diskspace` fails we
  // still compute `estimateBytes` so fixed `capGb` approval caps still work.
  const [disk, profiles, definitions] = await Promise.all([
    readDiskspace({ mediaType, rootFolder }, deps),
    arrRequest<unknown>(type, "/qualityprofile", {}, deps),
    arrRequest<unknown>(type, "/qualitydefinition", {}, deps),
  ]);
  if (!profiles.ok) return null;

  const sizes = definitions.ok ? qualityDefinitionSizes(definitions.body) : new Map<number, number>();
  const profileRecords = (asArray(profiles.body) ?? []).flatMap((entry) => {
    const record = asRecord(entry);
    return record ? [record] : [];
  });
  const chosen = profileRecords.find((record) => numberField(record, "id") === qualityProfileId);
  const rate = chosen ? profileMegabytesPerMinute(chosen, sizes) : null;
  if (rate === null) return null;

  const baselineId = baselineQualityProfileId ?? qualityProfileId;
  const baseline =
    baselineId === qualityProfileId
      ? chosen
      : profileRecords.find((record) => numberField(record, "id") === baselineId);
  const baselineRate = baseline ? profileMegabytesPerMinute(baseline, sizes) : null;

  // A film whose own runtime browse has not cached falls back to what the
  // household's films usually run. A series takes its runtime from the draft and
  // has no such fallback: episode length is the whole multiplier.
  let runtime = runtimeMinutes;
  if (mediaType === "movie" && (runtime === null || runtime <= 0)) {
    const library = await arrRequest<unknown>("radarr", "/movie", {}, deps);
    runtime = library.ok ? medianRuntime(library.body) : null;
  }
  if (runtime === null || runtime <= 0) return null;

  let estimateBytes: number | null;
  let effectiveTvBytesPerMinute: number | null = null;
  if (mediaType === "tv") {
    // The household's own bytes per minute for shows of about this length, when
    // there are any; the profile's ceiling when there are not. When the asker
    // picks a cheaper profile than the default, scale the sampled rate by the
    // ratio of profile ceilings so lesser options stay consistent and never loop.
    const library = await arrRequest<unknown>("sonarr", "/series", {}, deps);
    const sampled = library.ok ? sampledBytesPerMinute(seriesLibraryEntries(library.body), { runtimeMinutes: runtime }) : null;
    const bytesPerMinute =
      sampled !== null
        ? baselineId !== qualityProfileId && baselineRate !== null && baselineRate > 0
          ? sampled * (rate / baselineRate)
          : sampled
        : rate * 1024 * 1024;
    effectiveTvBytesPerMinute = bytesPerMinute;
    estimateBytes = estimateEpisodesBytes({ episodes: episodes!, runtimeMinutes: runtime, bytesPerMinute });
  } else {
    estimateBytes = estimateMovieBytes({ runtimeMinutes: runtime, megabytesPerMinute: rate });
  }
  if (estimateBytes === null) return null;

  const allowedByBaseline =
    qualityProfileId === baselineId
      ? true
      : lesserQualityOptions(profiles.body, sizes, {
          runtimeMinutes: runtime,
          selectedRate: baselineRate,
          selectedId: baselineId,
          episodes: mediaType === "tv" ? episodes : null,
        }).some((option) => option.qualityProfileId === qualityProfileId);

  const floorBytes = readStorageFloorBytes();
  const plan = disk ? planAsk({ freeBytes: disk.freeBytes, estimateBytes, floorBytes }) : null;

  return {
    estimateBytes,
    freeBytes: disk?.freeBytes ?? null,
    freeAfterBytes: plan?.freeAfterBytes ?? null,
    floorBytes,
    path: disk?.path ?? null,
    lessers: lesserQualityOptions(profiles.body, sizes, {
      runtimeMinutes: runtime,
      selectedRate: rate,
      selectedId: qualityProfileId,
      episodes: mediaType === "tv" ? episodes : null,
      selectedBytesPerMinute: effectiveTvBytesPerMinute,
    }),
    blocks: plan?.blocks ?? false,
    allowedByBaseline,
  };
}

/** The warning, when there is one to give: the floor is set and this ask crosses it. */
export function warningFromFacts(facts: AskFacts | null, needsApproval = false): AskWarning | null {
  if (
    !facts ||
    !facts.blocks ||
    facts.floorBytes === null ||
    facts.freeAfterBytes === null ||
    facts.freeBytes === null ||
    facts.path === null
  ) {
    return null;
  }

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