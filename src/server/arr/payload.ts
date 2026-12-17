import type { ArrDefaults } from "./defaults";

/**
 * The two POST bodies, with no runtime dependency.
 *
 * They live apart from `radarr.ts` / `sonarr.ts` so that a script can import
 * *the function the app calls* rather than a copy of it: `scripts/live-arr.mjs`
 * runs under Node's type stripping against the real instances, and the point of
 * that pass is that the body arr accepts is the body this app builds, not a
 * mirror that can drift. Nothing here opens a socket or reads a setting.
 */

/**
 * The film POST body.
 *
 * `monitor: "movieOnly"` and `searchForMovie: true` are the two fields that make
 * a request a request: without the search, the row exists in Radarr and nothing
 * is looking for a file. `minimumAvailability` is the only value the probe
 * exercised on 5.3.6.
 */
export function movieAddBody(
  draft: Record<string, unknown>,
  defaults: ArrDefaults,
): Record<string, unknown> {
  return {
    ...draft,
    qualityProfileId: defaults.qualityProfileId,
    rootFolderPath: defaults.rootFolder,
    monitored: true,
    minimumAvailability: "released",
    addOptions: { searchForMovie: true, monitor: "movieOnly" },
  };
}

/**
 * The series POST body.
 *
 * The lookup resource already carries the season list with Sonarr's own
 * monitoring flags, so spreading it keeps whatever the instance considers
 * monitored. `searchForMissingEpisodes` is what makes the request a request; the
 * probe ran with it false to leave the user's library untouched, and a product
 * request that searches nothing is a row and no download.
 *
 * `languageProfileId` is sent only when the instance still has language profiles:
 * Sonarr v4 dropped the concept, and sending a field it no longer knows is a 400.
 */
export function seriesAddBody(
  draft: Record<string, unknown>,
  defaults: ArrDefaults,
  seasons: readonly number[] | null = null,
): Record<string, unknown> {
  // A partial ask monitors those seasons and nothing else: spreading the draft
  // would keep whatever the lookup marked, which for a fresh series is every
  // season, and that is the 100 GB the household did not ask for.
  const scope = seasons && seasons.length > 0 ? new Set(seasons) : null;
  let seasons_: Record<string, unknown>[] | undefined;
  if (scope) {
    const draftSeasons = Array.isArray(draft.seasons) ? draft.seasons : null;
    if (!draftSeasons || draftSeasons.length === 0) {
      throw new Error("Series draft has no seasons to match the requested season scope.");
    }
    const mapped = draftSeasons.flatMap((entry) => {
      if (!entry || typeof entry !== "object") return [];
      const season = entry as Record<string, unknown>;
      const number = typeof season.seasonNumber === "number" ? season.seasonNumber : null;
      if (number === null) return [];
      return [{ ...season, monitored: scope.has(number) }];
    });
    if (mapped.length === 0 || !mapped.some((entry) => entry.monitored === true)) {
      throw new Error("Requested seasons could not be mapped onto the series draft.");
    }
    seasons_ = mapped;
  }

  return {
    ...draft,
    ...(seasons_ ? { seasons: seasons_ } : {}),
    qualityProfileId: defaults.qualityProfileId,
    rootFolderPath: defaults.rootFolder,
    ...(defaults.languageProfileId === null ? {} : { languageProfileId: defaults.languageProfileId }),
    seasonFolder: true,
    monitored: true,
    addOptions: {
      // Omit `monitor` for partial-season requests so Sonarr honors `seasons[].monitored`
      // instead of unmonitoring everything with `monitor: "none"`.
      ...(seasons_ ? {} : { monitor: "all" }),
      ignoreEpisodesWithFiles: true,
      ignoreEpisodesWithoutFiles: false,
      searchForMissingEpisodes: true,
    },
  };
}