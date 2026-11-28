/**
 * The media-server vocabulary both a server module and a client component can
 * hold.
 *
 * This lives in `lib` rather than next to the database code so a card can name
 * a source without pulling `getDb` into the browser bundle. The server's
 * `LibrarySource` type re-exports this one; there is only one spelling of
 * "plex".
 */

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