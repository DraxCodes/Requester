/**
 * The TMDB genre catalogue, as the app names it.
 *
 * TMDB keeps two vocabularies: a film's `Science Fiction` (878) and a series'
 * `Sci-Fi & Fantasy` (10765) are different ids, and several genres exist in one
 * kind only. This table is the one place that pairing is written, so a chip, a
 * card and a discover request cannot disagree about what "Sci-Fi" means.
 *
 * It is code-owned reference data, not a fetched vocabulary (lane 9, D2): the
 * ids are stable, and a network call here would add a cache table, a migration
 * and a cold-start failure for data that changes roughly never. A genre TMDB
 * adds later is simply unknown until it is added below; a title still shows the
 * name it was given, it just is not a link.
 *
 * Runtime code reads the pairing from here alone. `scripts/seed.mjs` repeats the
 * ids its fixtures carry, exactly as it repeats every row id — it is evidence
 * data, and the capture is what catches a fixture that drifts.
 *
 * Pure and client-safe: the poster card, the browse chips and the server seam
 * all import this, and none of them should pull a database into a bundle.
 *
 * `shortLabel` is what the card's meta line uses; `label` is what the title
 * page's chip and the genre page heading use.
 */

export type GenreMedia = "movie" | "tv";

/**
 * The cuts a genre page can draw. They are the universal cuts (`Popular`,
 * `Top rated`, `Coming soon`, `Hidden gems`), not sub-topic keyword rails, and
 * each is a parameterised `/discover` row like the original popular/upcoming
 * pair.
 */
export type GenreCut = "popular" | "upcoming" | "top-rated" | "hidden-gems";

/**
 * The URL switch the genre page still understands. `upcoming` is the existing
 * deep link to the coming-soon cut; the default view draws the sibling rails
 * (popular, top rated, hidden gems) instead of a chip row.
 */
export type GenreSort = "popular" | "upcoming";

/** The cache key a genre row lands in, and the row id the seam reads. */
export type GenreRowId = `genre:${GenreMedia}:${number}:${GenreCut}`;

/** Which kind and cut each rail on a genre page is drawn from, in draw order. */
export type GenreRailSpec = { mediaType: GenreMedia; cut: GenreCut };

export type GenreKind = {
  /** TMDB's id for this genre in this media type. */
  id: number;
  /** TMDB's name, used on the title page's chip and in the row copy. */
  label: string;
  /** A compact form for the card's `2021 · Film · …` line. */
  shortLabel: string;
};

export type GenreDef = {
  /** Stable URL word. Never derived from a label at render time. */
  slug: string;
  /** The word on the genre menu chip and the genre page heading. */
  label: string;
  /** TMDB's film genre, when it has an honest counterpart. */
  movie?: GenreKind;
  /** TMDB's TV genre, when it has an honest counterpart. */
  tv?: GenreKind;
};

/**
 * Every genre either TMDB vocabulary carries.
 *
 * A `—` kind is deliberate, not an omission: TV has no Adventure, Fantasy,
 * Horror, Romance or Thriller of its own, and mapping those to a broader TV
 * genre would make the rail's heading a claim the data cannot keep. `action`
 * and `sci-fi` do map to TV's broader labels, and their series rails say so
 * (`Action & Adventure`, `Sci-Fi & Fantasy`).
 */
export const GENRES: readonly GenreDef[] = [
  {
    slug: "sci-fi",
    label: "Sci-Fi",
    movie: { id: 878, label: "Science Fiction", shortLabel: "Sci-Fi" },
    tv: { id: 10765, label: "Sci-Fi & Fantasy", shortLabel: "Sci-Fi" },
  },
  {
    slug: "action",
    label: "Action",
    movie: { id: 28, label: "Action", shortLabel: "Action" },
    tv: { id: 10759, label: "Action & Adventure", shortLabel: "Action" },
  },
  {
    slug: "adventure",
    label: "Adventure",
    movie: { id: 12, label: "Adventure", shortLabel: "Adventure" },
  },
  {
    slug: "animation",
    label: "Animation",
    movie: { id: 16, label: "Animation", shortLabel: "Animation" },
    tv: { id: 16, label: "Animation", shortLabel: "Animation" },
  },
  {
    slug: "comedy",
    label: "Comedy",
    movie: { id: 35, label: "Comedy", shortLabel: "Comedy" },
    tv: { id: 35, label: "Comedy", shortLabel: "Comedy" },
  },
  {
    slug: "crime",
    label: "Crime",
    movie: { id: 80, label: "Crime", shortLabel: "Crime" },
    tv: { id: 80, label: "Crime", shortLabel: "Crime" },
  },
  {
    slug: "documentary",
    label: "Documentary",
    movie: { id: 99, label: "Documentary", shortLabel: "Documentary" },
    tv: { id: 99, label: "Documentary", shortLabel: "Documentary" },
  },
  {
    slug: "drama",
    label: "Drama",
    movie: { id: 18, label: "Drama", shortLabel: "Drama" },
    tv: { id: 18, label: "Drama", shortLabel: "Drama" },
  },
  {
    slug: "family",
    label: "Family",
    movie: { id: 10751, label: "Family", shortLabel: "Family" },
    tv: { id: 10751, label: "Family", shortLabel: "Family" },
  },
  {
    slug: "fantasy",
    label: "Fantasy",
    movie: { id: 14, label: "Fantasy", shortLabel: "Fantasy" },
  },
  {
    slug: "history",
    label: "History",
    movie: { id: 36, label: "History", shortLabel: "History" },
  },
  {
    slug: "horror",
    label: "Horror",
    movie: { id: 27, label: "Horror", shortLabel: "Horror" },
  },
  {
    slug: "kids",
    label: "Kids",
    tv: { id: 10762, label: "Kids", shortLabel: "Kids" },
  },
  {
    slug: "music",
    label: "Music",
    movie: { id: 10402, label: "Music", shortLabel: "Music" },
  },
  {
    slug: "mystery",
    label: "Mystery",
    movie: { id: 9648, label: "Mystery", shortLabel: "Mystery" },
    tv: { id: 9648, label: "Mystery", shortLabel: "Mystery" },
  },
  {
    slug: "news",
    label: "News",
    tv: { id: 10763, label: "News", shortLabel: "News" },
  },
  {
    slug: "reality",
    label: "Reality",
    tv: { id: 10764, label: "Reality", shortLabel: "Reality" },
  },
  {
    slug: "romance",
    label: "Romance",
    movie: { id: 10749, label: "Romance", shortLabel: "Romance" },
  },
  {
    slug: "soap",
    label: "Soap",
    tv: { id: 10766, label: "Soap", shortLabel: "Soap" },
  },
  {
    slug: "talk",
    label: "Talk",
    tv: { id: 10767, label: "Talk", shortLabel: "Talk" },
  },
  {
    slug: "thriller",
    label: "Thriller",
    movie: { id: 53, label: "Thriller", shortLabel: "Thriller" },
  },
  {
    slug: "tv-movie",
    label: "TV Movie",
    movie: { id: 10770, label: "TV Movie", shortLabel: "TV Movie" },
  },
  {
    slug: "war",
    label: "War",
    movie: { id: 10752, label: "War", shortLabel: "War" },
    tv: { id: 10768, label: "War & Politics", shortLabel: "War" },
  },
  {
    slug: "western",
    label: "Western",
    movie: { id: 37, label: "Western", shortLabel: "Western" },
    tv: { id: 37, label: "Western", shortLabel: "Western" },
  },
];

/** The chip row on `/browse`, in reading order. Every slug exists above. */
export const FEATURED_GENRES: readonly string[] = [
  "sci-fi",
  "action",
  "comedy",
  "drama",
  "crime",
  "animation",
  "family",
  "mystery",
  "documentary",
  "horror",
];

const BY_SLUG = new Map(GENRES.map((genre) => [genre.slug, genre]));

export function genreBySlug(raw: string | null | undefined): GenreDef | null {
  if (!raw) return null;
  return BY_SLUG.get(raw) ?? null;
}

export function genreKindFor(
  genre: GenreDef | null | undefined,
  mediaType: GenreMedia,
): GenreKind | null {
  if (!genre) return null;
  return (mediaType === "movie" ? genre.movie : genre.tv) ?? null;
}

/**
 * Which rails a genre page draws under one kind filter, in draw order.
 *
 * The page's subtitle, its missing-kind panel and the seam that fetches the rows
 * all ask this one question; answering it separately is how a page ends up
 * promising a series rail that was never requested.
 */
export function genreKindsFor(
  genre: GenreDef,
  filter: "all" | "films" | "series",
): GenreMedia[] {
  const kinds: GenreMedia[] = [];
  if (filter !== "series" && genre.movie) kinds.push("movie");
  if (filter !== "films" && genre.tv) kinds.push("tv");
  return kinds;
}

/**
 * Which rails a genre page draws under one kind filter and ordering, in draw
 * order.
 *
 * `?sort=upcoming` keeps its old narrow meaning: the coming-soon cut, one rail
 * per kind. The default view draws the sibling cuts instead of a chip row: three
 * per kind when both kinds exist (six rails, the cold-render cap), and all four
 * when the kind filter leaves one kind. The page's subtitle, its missing-kind
 * panel and the seam that fetches the rows all ask this one question.
 */
export function genreRailSpecs(
  genre: GenreDef,
  filter: "all" | "films" | "series",
  sort: GenreSort,
): GenreRailSpec[] {
  const kinds = genreKindsFor(genre, filter);
  if (kinds.length === 0) return [];
  if (sort === "upcoming") return kinds.map((mediaType) => ({ mediaType, cut: "upcoming" }));

  const cuts: GenreCut[] =
    kinds.length === 1
      ? ["popular", "top-rated", "hidden-gems", "upcoming"]
      : ["popular", "top-rated", "hidden-gems"];

  const specs: GenreRailSpec[] = [];
  for (const cut of cuts) {
    for (const mediaType of kinds) specs.push({ mediaType, cut });
  }
  return specs;
}

/** The genre a title's (kind, id) belongs to, by id first and name second. */
export function genreForTitle(
  mediaType: GenreMedia,
  id: number | null | undefined,
  name?: string | null,
): GenreDef | null {
  if (id !== null && id !== undefined) {
    for (const genre of GENRES) {
      const kind = genreKindFor(genre, mediaType);
      if (kind && kind.id === id) return genre;
    }
  }

  const wanted = name?.trim().toLowerCase();
  if (!wanted) return null;
  for (const genre of GENRES) {
    const kind = genreKindFor(genre, mediaType);
    if (kind && kind.label.toLowerCase() === wanted) return genre;
  }
  return null;
}

/** The catalogue row for a title's own genre, for the card's short label. */
export function genreKindForTitle(
  mediaType: GenreMedia,
  id: number | null | undefined,
  name?: string | null,
): GenreKind | null {
  return genreKindFor(genreForTitle(mediaType, id, name), mediaType);
}

/** What the card's `2021 · Film · …` line says, or null when it knows nothing. */
export function cardGenreLabel(title: {
  mediaType: GenreMedia;
  genres?: string[];
  genreIds?: number[];
}): string | null {
  const name = title.genres?.[0] ?? null;
  const id = title.genreIds?.[0] ?? null;
  const kind = genreKindForTitle(title.mediaType, id, name);
  return kind?.shortLabel ?? name;
}

export type TitleGenre = {
  name: string;
  genre: GenreDef | null;
};

/**
 * A title page's chips, from the detail names and/or the list ids.
 *
 * Names win because they are TMDB's own display words; ids fill a payload that
 * arrived from a list and has no names, and ids are what make the chip a link.
 * A name the catalogue does not know still renders, as plain text.
 */
export function titleGenres(
  mediaType: GenreMedia,
  genres?: string[],
  genreIds?: number[],
): TitleGenre[] {
  const names = genres ?? [];
  if (names.length > 0) {
    return names.map((name, index) => ({
      name,
      genre: genreForTitle(mediaType, genreIds?.[index], name),
    }));
  }

  return (genreIds ?? []).flatMap((id) => {
    const genre = genreForTitle(mediaType, id, null);
    const kind = genreKindFor(genre, mediaType);
    return kind ? [{ name: kind.label, genre }] : [];
  });
}

export function genreRowId(
  mediaType: GenreMedia,
  genreId: number,
  cut: GenreCut,
): GenreRowId {
  return `genre:${mediaType}:${genreId}:${cut}`;
}

function sentenceCase(value: string): string {
  return value.length === 0 ? value : `${value.slice(0, 1).toUpperCase()}${value.slice(1)}`;
}

function kindNoun(genre: GenreDef, mediaType: GenreMedia): string | null {
  const kind = genreKindFor(genre, mediaType);
  if (!kind) return null;
  // TMDB's `TV Movie` names the format, so the plural is `TV movies`, not the
  // literal `tv movie films` the pattern below would produce.
  if (mediaType === "movie" && genre.slug === "tv-movie") return "TV movies";
  // Films use the menu's word (Sci-Fi, not TMDB's Science Fiction); series use
  // TMDB's own TV name, because that is the set the row actually contains.
  const name = mediaType === "movie" ? genre.label : kind.label;
  return `${name.toLowerCase()} ${mediaType === "movie" ? "films" : "series"}`;
}

/** The heading on a genre rail: "Popular sci-fi films", "Top rated …". */
export function genreRailLabel(
  genre: GenreDef,
  mediaType: GenreMedia,
  cut: GenreCut,
): string {
  const noun = kindNoun(genre, mediaType);
  if (!noun) return "";
  if (cut === "upcoming") return sentenceCase(`${noun} coming soon`);
  if (cut === "top-rated") return `Top rated ${noun}`;
  if (cut === "hidden-gems") return `Hidden gem ${noun}`;
  return `Popular ${noun}`;
}

/**
 * The sentence under the genre heading. It names only the rails the current
 * type filter will draw, so it never promises a series rail that is not there.
 */
export function genreSubtitle(
  genre: GenreDef,
  filter: "all" | "films" | "series",
  sort: GenreSort,
): string {
  const kinds = genreKindsFor(genre, filter);
  const nouns = kinds.map((kind) => kindNoun(genre, kind)!);
  if (nouns.length === 0) return "";

  const joined = nouns.length === 1 ? nouns[0]! : `${nouns[0]} and ${nouns.slice(1).join(" and ")}`;

  if (sort === "upcoming") {
    return nouns.length === 1
      ? `${sentenceCase(joined)} coming soon.`
      : `${sentenceCase(nouns[0]!)} and ${nouns.slice(1).join(" and ")} coming soon.`;
  }

  return kinds.length === 1
    ? `Popular, top rated, coming soon and hidden gems in ${joined}.`
    : `Popular, top rated and hidden gems in ${joined}.`;}

/** What to say when the chosen kind has no genre counterpart. */
export function genreMissingKindCopy(
  genre: GenreDef,
  filter: "all" | "films" | "series",
): { title: string; body: string } | null {
  if (genreKindsFor(genre, filter).length > 0) return null;

  if (filter === "series") {
    return {
      title: "This genre is films only.",
      body: `TMDB lists ${genre.label.toLowerCase()} as a film genre, not a series genre. The films are still here.`,
    };
  }
  if (filter === "films") {
    return {
      title: "This genre is series only.",
      body: `TMDB lists ${genre.label.toLowerCase()} as a series genre, not a film genre. The series are still here.`,
    };
  }
  return null;
}