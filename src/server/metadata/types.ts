/**
 * The metadata seam's vocabulary. Lane 1 (browse) owns this directory.
 *
 * A title is identified by `(tmdbId, mediaType)` and never by name — TMDB
 * reuses titles, and a movie and a series can share an id.
 */

export type MediaType = "movie" | "tv";

export type ShelfTitle = {
  tmdbId: number;
  mediaType: MediaType;
  title: string;
  overview: string;
  posterPath: string | null;
  backdropPath: string | null;
  year: number | null;
  voteAverage: number | null;
};

export type ShelfState = "fresh" | "stale" | "unconfigured" | "error";

export type ShelfResult = {
  titles: ShelfTitle[];
  fetchedAt: Date | null;
  state: ShelfState;
};

export type TmdbCredentialKind = "bearer" | "key";

export type TmdbCredential = {
  /** The raw credential. Server-side only; never put this in a component prop. */
  value: string;
  kind: TmdbCredentialKind;
  source: "settings" | "environment";
};