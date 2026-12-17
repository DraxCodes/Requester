/**
 * The media-server vocabulary both a server module and a client component can
 * hold.
 *
 * This lives in `lib` rather than next to the database code so a card can name
 * a source without pulling `getDb` into the browser bundle. The server's
 * `LibrarySource` type re-exports this one; there is only one spelling of
 * "plex".
 */

import { formatAirDate } from "./format";

export type LibrarySource = "plex" | "jellyfin";

/** The key a poster card looks itself up by. */
export function availabilityKey(mediaType: "movie" | "tv", tmdbId: number): string {
  return `${mediaType}:${tmdbId}`;
}

/**
 * The tags a page computed once, keyed by `mediaType:tmdbId`.
 *
 * A page builds this from one batch read and hands the same map to every rail
 * and wall below it, so no card ever opens its own query.
 */
export type AvailabilityMap = Map<string, LibrarySource[]>;

/**
 * The titles a page's one batch read found in Radarr or Sonarr, keyed the same
 * way. Sparse: a title that is not tracked has no entry.
 */
export type ArrPresenceMap = Set<string>;

/** The product's own spelling, used in the admin form and the tag. */
export function librarySourceLabel(source: LibrarySource): string {
  return source === "jellyfin" ? "Jellyfin" : "Plex";
}

/**
 * The poster tag's word.
 *
 * One source is named. Two sources are "Available", because "On Plex and
 * Jellyfin" is wider than the poster can carry at 375. The sources remain in
 * the accessible name, so nothing is lost to a screen reader.
 */
export function availabilityLabel(sources: LibrarySource[]): string | null {
  if (sources.length === 0) return null;
  if (sources.length === 1) return `On ${librarySourceLabel(sources[0]!)}`;
  return "Available";
}

/** `on Plex`, `on Plex and Jellyfin` — the phrase a card appends to its name. */
export function availabilityName(sources: LibrarySource[]): string | null {
  if (sources.length === 0) return null;
  return `on ${sources.map(librarySourceLabel).join(" and ")}`;
}

/** `On Plex and Jellyfin` — the chip's source line, sentence-cased. */
export function availabilitySourcesLine(sources: LibrarySource[]): string | null {
  if (sources.length === 0) return null;
  return `On ${sources.map(librarySourceLabel).join(" and ")}`;
}

/**
 * Whether one episode of a series the media server indexes is here.
 *
 * `owned` wins over the air date: a file the server has is here, whatever TMDB
 * says. `missing` is only claimed for an episode whose date has passed, so an
 * announced but unaired episode is never called missing. An episode with no
 * date is `upcoming`, the least wrong word — it does not claim it aired.
 *
 * Only call this for a show the index knows (`indexed` true). For an unindexed
 * show the absence of a row means "unknown", not "missing".
 */
export type EpisodeAvailability = "on-plex" | "missing" | "upcoming";

export function episodeAvailability(
  owned: ReadonlySet<number>,
  episode: { number: number; airDate: string | null },
  today: string,
): EpisodeAvailability {
  if (owned.has(episode.number)) return "on-plex";
  if (episode.airDate !== null && episode.airDate <= today) return "missing";
  return "upcoming";
}

/** The pill's word. Text carries the meaning; the dot is decoration. */
export function episodeAvailabilityLabel(
  status: EpisodeAvailability,
  airDate: string | null,
  sourceLabel = "Plex",
): string {
  switch (status) {
    case "on-plex":
      return `On ${sourceLabel}`;
    case "missing":
      return "Missing";
    case "upcoming":
      return airDate ? `Upcoming ${formatAirDate(airDate)}` : "Upcoming";
  }
}

/**
 * The season header's one line, from the counts the page just computed.
 *
 * Zero segments are omitted, so a fully owned season reads `All 6 on Plex` and
 * a partly owned one reads `3 of 6 on Plex · 2 missing · 1 upcoming`. A season
 * TMDB lists no episodes for says nothing.
 */
export function seasonSummaryLine(
  counts: { owned: number; missing: number; upcoming: number },
  total: number,
  sourceLabel = "Plex",
): string | null {
  if (total <= 0) return null;

  const head =
    counts.owned >= total
      ? `All ${total} on ${sourceLabel}`
      : counts.owned === 0
        ? `None on ${sourceLabel}`
        : `${counts.owned} of ${total} on ${sourceLabel}`;

  const rest = [
    counts.missing > 0 ? `${counts.missing} missing` : null,
    counts.upcoming > 0 ? `${counts.upcoming} upcoming` : null,
  ].filter((part): part is string => part !== null);

  return [head, ...rest].join(" · ");
}

/**
 * The season card's line on the title page.
 *
 * The title payload has per-season episode counts but no air dates, so a card
 * cannot separate missing from upcoming and does not try: it states owned vs
 * listed. Null means there is no episode index for the show, so the card says
 * nothing rather than claiming every episode is absent.
 */
export function seasonCardLine(
  owned: number,
  total: number,
  sourceLabel = "Plex",
): string | null {
  if (total <= 0) return null;
  if (owned <= 0) return `None on ${sourceLabel}`;
  if (owned >= total) return `On ${sourceLabel}`;
  return `${owned} of ${total} on ${sourceLabel}`;
}