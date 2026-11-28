/**
 * The metadata seam's vocabulary. Lane 1 (browse) owns this directory.
 *
 * A title is identified by `(tmdbId, mediaType)` and never by name — TMDB
 * reuses titles, and a movie and a series can share an id.
 */
import type { GenreRowId } from "@/lib/genres";

export type MediaType = "movie" | "tv";

export type CastMember = {
  name: string;
  character: string | null;
  /**
   * TMDB `profile_path`, or null when the person has no photo. Optional because
   * a cast list cached before this field existed has no key at all.
   */
  profilePath?: string | null;
};

/**
 * One playable video, reduced to what the page needs.
 *
 * `key` is a public YouTube id, not a secret; it is validated to the id alphabet
 * before it ever reaches an iframe URL. `type` is the TMDB type after filtering,
 * so a renderer can branch without trusting the string's case.
 */
export type Trailer = {
  key: string;
  name: string;
  type: "Trailer" | "Teaser" | "Clip";
};

/**
 * One season, as a title payload lists it.
 *
 * The season list is free: TMDB returns it inside the base `/tv/{id}` response,
 * so the title page can name every season without a second call. Episodes are
 * the expensive part and live in their own payload (`SeasonDetail`).
 */
export type Season = {
  /** TMDB `season_number`. 0 is Specials and always sorts last. */
  number: number;
  /** TMDB `name`, or "Season N" / "Specials" when TMDB omits it. */
  name: string;
  episodeCount: number;
  /** From `air_date`; null when TMDB has no date for the season. */
  airYear: number | null;
  /**
   * TMDB `poster_path` for this season. Optional because a payload cached
   * before this field existed is still valid; the 6 h title TTL fills it in.
   */
  posterPath?: string | null;
};

/** One episode, as the season list and the episode page read it. */
export type Episode = {
  number: number;
  name: string;
  /** TMDB `air_date`, `YYYY-MM-DD`, already validated. Null when absent. */
  airDate: string | null;
  runtimeMinutes: number | null;
  /** TMDB `still_path` (a 16:9 image). Optional for old cached payloads. */
  stillPath?: string | null;
  /** TMDB episode `overview`. Optional; null/absent means "not available". */
  overview?: string | null;
};

/**
 * One season's page payload, cached in its own row.
 *
 * `overview` is season-level, not per-episode: the season page shows it once
 * above the list instead of repeating a clamped synopsis twenty times.
 */
export type SeasonDetail = {
  seasonNumber: number;
  name: string;
  overview: string | null;
  episodes: Episode[];
  /** TMDB season `poster_path`; null/absent is a typographic card. */
  posterPath?: string | null;
  /** TMDB season `air_date`, `YYYY-MM-DD`, when it has one. */
  airDate?: string | null;
};

/**
 * One title, as a list payload or as an enriched detail payload.
 *
 * The card fields are always present. Everything below the comment is written
 * by a detail visit and absent on a list payload: a list is what the grid
 * needs, a detail page is what one title needs, and merging the second into
 * the first means the two never disagree about `title` or `posterPath`.
 */
export type ShelfTitle = {
  tmdbId: number;
  mediaType: MediaType;
  title: string;
  overview: string;
  posterPath: string | null;
  backdropPath: string | null;
  year: number | null;
  voteAverage: number | null;

  /** Detail-only fields. Absent until a detail visit stores them. */
  tagline?: string | null;
  /** Films only: TMDB `runtime`, minutes. */
  runtimeMinutes?: number | null;
  /** Series only: TMDB `number_of_seasons` / `number_of_episodes`. */
  seasonCount?: number | null;
  episodeCount?: number | null;
  /** Series only: every season, specials last. Empty means none listed. */
  seasons?: Season[];
  status?: string | null;
  /** Detail names, in TMDB's order. Kept for cached payloads and display. */
  genres?: string[];
  /**
   * TMDB genre ids: a list/search item's `genre_ids`, or a detail payload's
   * `genres[].id`. Additive so an old cached card still renders; the catalogue
   * resolves these to names and slug links.
   */
  genreIds?: number[];
  cast?: CastMember[];
  /** Up to three playable YouTube videos, best first. Empty means none. */
  trailers?: Trailer[];
  /**
   * TMDB's external ids, fetched with the detail payload. Only one field is kept:
   * Sonarr identifies a series by TVDB id, and the app needs it to pick the right
   * item out of a `tmdb:` lookup that can return more than one.
   */
  externalIds?: { tvdbId: number | null };
};

export type ShelfState = "fresh" | "stale" | "unconfigured" | "error";

export type ShelfResult = {
  titles: ShelfTitle[];
  fetchedAt: Date | null;
  state: ShelfState;
};

/** A list with a fixed endpoint and one snapshot row. */
export type FixedRowId =
  | "trending-week"
  | "trending-movie-week"
  | "trending-tv-week"
  | "films-upcoming"
  | "series-on-air";

/**
 * Every list the app caches. `shelf.id` doubles as the cache key.
 *
 * A genre row is parameterised (`genre:movie:878:popular`) rather than adding a
 * fixed id per genre × kind × sort, so the catalogue can grow without growing
 * `ROW_SPECS`; the row id is still a plain `shelf` string.
 */
export type RowId = FixedRowId | GenreRowId;

/**
 * A rail on the page, not a cache row.
 *
 * The id is the topic, because the row behind `popular` changes with the kind
 * filter: `trending-week` for all, `trending-movie-week` for films. Keying a
 * section by its cache row would remount and relabel the rail when the filter
 * changes, which is exactly what should feel like the same rail narrowing.
 */
export type SectionId = "popular" | "cinemas" | "airing" | "genre-films" | "genre-series";

export type BrowseSection = {
  id: SectionId;
  label: string;
  titles: ShelfTitle[];
  state: ShelfState;
};

export type SearchResult = {
  query: string;
  page: number;
  totalPages: number;
  titles: ShelfTitle[];
  /** `idle` is an empty query: nothing was asked, so nothing is wrong. */
  state: ShelfState | "idle";
};

export type DetailState = "fresh" | "stale" | "unconfigured" | "notfound" | "error";

export type DetailResult = {
  title: ShelfTitle | null;
  state: DetailState;
};

export type SeasonState = "fresh" | "stale" | "unconfigured" | "error";

export type SeasonResult = {
  season: SeasonDetail | null;
  state: SeasonState;
};

export type TmdbCredentialKind = "bearer" | "key";

export type TmdbCredential = {
  /** The raw credential. Server-side only; never put this in a component prop. */
  value: string;
  kind: TmdbCredentialKind;
  source: "settings" | "environment";
};