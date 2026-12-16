/**
 * The browse filter, as the URL spells it.
 *
 * "films" and "series" are the words on the cards, so they are also the words in
 * the query string: a link a person copies should read the way the page does.
 * The metadata seam translates them to TMDB's `movie` / `tv` where it must.
 *
 * Pure and dependency-free on purpose: both pages, the chip component and the
 * server-rendered subtitle read it, and none of them should pull in a server
 * module to do it.
 */

import { genreBySlug, type GenreSort } from "./genres";
import { seasonBySlug } from "./seasons";

export type BrowseFilter = "all" | "films" | "series";

/** In the order they are drawn: the widest choice first, then the two cuts. */
export const BROWSE_FILTERS: readonly BrowseFilter[] = ["all", "films", "series"];

export const FILTER_LABEL: Record<BrowseFilter, string> = {
  all: "All",
  films: "Films",
  series: "Series",
};

const SUBTITLES: Record<BrowseFilter, string> = {
  all: "Popular on TMDB this week, plus what’s in cinemas soon and what’s still airing.",
  films: "Popular films this week, plus what’s in cinemas soon.",
  series: "Popular series this week, plus what’s still airing.",
};

/**
 * An unknown or absent value is `all`, not an error: `?type=` is a link someone
 * may have edited, and a page that 404s on it is worse than the page it meant.
 */
export function parseBrowseFilter(raw: string | undefined | null): BrowseFilter {
  return raw === "films" || raw === "series" ? raw : "all";
}

/** What the page says it is showing, in the voice the rows are labelled in. */
export function subtitleFor(filter: BrowseFilter): string {
  return SUBTITLES[filter];
}

/**
 * The genre slug, as the URL spells it.
 *
 * An unknown slug is `null`, exactly like an unknown `type`: a hand-edited URL
 * renders the default page rather than a 404 or a guess.
 */
export function parseBrowseGenre(raw: string | undefined | null): string | null {
  const value = (raw ?? "").trim();
  return genreBySlug(value) ? value : null;
}

/** Popular is the default, so it has one spelling and no parameter. */
export function parseGenreSort(raw: string | undefined | null): GenreSort {
  return raw === "upcoming" ? "upcoming" : "popular";
}

/**
 * The seasonal collection slug, as the URL spells it.
 *
 * The same rule as an unknown genre: an absent or unknown slug is no season,
 * never a 404 or a guess.
 */
export function parseBrowseSeason(raw: string | undefined | null): string | null {
  const value = (raw ?? "").trim();
  return seasonBySlug(value) ? value : null;
}

/**
 * The link that selects a filter.
 *
 * `all` is the canonical page and carries no parameter, so `/browse` is the one
 * URL for the default state; `q` survives the switch because on `/` the search
 * narrows the rails rather than replacing them.
 *
 * `genre` and `sort` are carried on every link that should keep them: the type
 * chips narrow a genre, and the genre/sort chips must not widen it. `sort` is
 * written only when it is `upcoming`, because popular is the default.
 */
export function filterHref({
  path,
  filter,
  q,
  genre,
  sort,
  season,
}: {
  path: string;
  filter: BrowseFilter;
  q?: string;
  genre?: string | null;
  sort?: GenreSort;
  season?: string | null;
}): string {
  const params = new URLSearchParams();
  if (filter !== "all") params.set("type", filter);
  if (season) params.set("season", season);
  else if (genre) params.set("genre", genre);
  if (genre && !season && sort === "upcoming") params.set("sort", "upcoming");
  const query = (q ?? "").trim();
  if (query) params.set("q", query);
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}

/** A title chip's destination: the genre page, both kinds, popular. */
export function genreHref(slug: string): string {
  return filterHref({ path: "/browse", filter: "all", genre: slug });
}

/** A seasonal chip's destination: that season's collection, both kinds. */
export function seasonHref(slug: string): string {
  return filterHref({ path: "/browse", filter: "all", season: slug });
}

/**
 * The same link with the retry flag on it.
 *
 * "Try again" is a query parameter, not a button, so on a filtered page it has
 * to keep the filter — a retry that silently widens the page to All would make
 * the person re-choose what they were already looking at.
 */
export function withRefresh(href: string): string {
  return `${href}${href.includes("?") ? "&" : "?"}refresh=1`;
}