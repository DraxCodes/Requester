/**
 * Seasonal collections: code-owned calendar windows and TMDB keyword rows.
 *
 * A season is a small reference table, not a fetched vocabulary: the keyword
 * ids are stable TMDB ids, the windows are the only calendar logic, and both
 * are pure so the browse page, the metadata seam and tests read one answer.
 *
 * All windows are UTC month/day pairs, inclusive at both ends. A window whose
 * start is after its end wraps the new year (Christmas runs from 15 November
 * to 5 January). Off-season the collection is hidden from the default browse
 * page, while `?season=<slug>` stays a live URL with an out-of-season note.
 */

export type SeasonSlug = "christmas" | "halloween" | "valentines" | "summer";

export type SeasonMedia = "movie" | "tv";

/** The two seasonal cuts each kind draws. */
export type SeasonCut = "popular" | "top-rated";

export type SeasonRowId = `season:${SeasonSlug}:${SeasonMedia}:${SeasonCut}`;

export type MonthDay = { month: number; day: number };

export type SeasonDef = {
  /** Stable URL word. Never derived from a label at render time. */
  slug: SeasonSlug;
  /** Heading, chip and row-noun word. */
  label: string;
  /** TMDB keyword id for the season. */
  keywordId: number;
  /** First day in season, UTC, inclusive. */
  start: MonthDay;
  /** Last day in season, UTC, inclusive. */
  end: MonthDay;
  /** One sentence under the seasonal heading while the season is active. */
  tagline: string;
};

/**
 * The four collections that ship in the first cut.
 *
 * These are universal seasonal collections (not holiday-specific sub-topics):
 * the keyword id is the verified TMDB keyword the discover rows filter on.
 */
export const SEASONS: readonly SeasonDef[] = [
  {
    slug: "christmas",
    label: "Christmas",
    keywordId: 207317,
    start: { month: 11, day: 15 },
    end: { month: 1, day: 5 },
    tagline: "Films and series for the festive season.",
  },
  {
    slug: "halloween",
    label: "Halloween",
    keywordId: 3335,
    start: { month: 10, day: 1 },
    end: { month: 10, day: 31 },
    tagline: "Films and series for Halloween.",
  },
  {
    slug: "valentines",
    label: "Valentine’s",
    keywordId: 160404,
    start: { month: 2, day: 1 },
    end: { month: 2, day: 15 },
    tagline: "Films and series for Valentine’s.",
  },
  {
    slug: "summer",
    label: "Summer",
    keywordId: 13088,
    start: { month: 6, day: 1 },
    end: { month: 8, day: 31 },
    tagline: "Films and series for summer.",
  },
];

const BY_SLUG = new Map(SEASONS.map((season) => [season.slug, season]));

export function seasonBySlug(raw: string | null | undefined): SeasonDef | null {
  if (!raw) return null;
  return BY_SLUG.get(raw as SeasonSlug) ?? null;
}

function monthDayNumber(month: number, day: number): number {
  return month * 100 + day;
}

/** True when the UTC calendar day falls inside the season's window. */
export function isSeasonActive(season: SeasonDef, now: Date = new Date()): boolean {
  const day = monthDayNumber(now.getUTCMonth() + 1, now.getUTCDate());
  const start = monthDayNumber(season.start.month, season.start.day);
  const end = monthDayNumber(season.end.month, season.end.day);
  if (start <= end) return day >= start && day <= end;
  return day >= start || day <= end;
}

/** Every season active on the given UTC day, in catalogue order. */
export function activeSeasons(now: Date = new Date()): SeasonDef[] {
  return SEASONS.filter((season) => isSeasonActive(season, now));
}

export function seasonRowId(
  slug: SeasonSlug,
  mediaType: SeasonMedia,
  cut: SeasonCut,
): SeasonRowId {
  return `season:${slug}:${mediaType}:${cut}`;
}

function seasonNoun(season: SeasonDef, mediaType: SeasonMedia): string {
  // Season labels are proper nouns ("Christmas", "Valentine’s"), unlike the
  // genre nouns the headings lower-case, so the label keeps its own case.
  return `${season.label} ${mediaType === "movie" ? "films" : "series"}`;
}

/** The heading on a seasonal rail: "Popular Christmas films" / "Top rated …". */
export function seasonRailLabel(
  season: SeasonDef,
  mediaType: SeasonMedia,
  cut: SeasonCut,
): string {
  const noun = seasonNoun(season, mediaType);
  return cut === "top-rated" ? `Top rated ${noun}` : `Popular ${noun}`;
}

/** The single preview rail on `/browse` names only what it contains. */
export function seasonPreviewLabel(
  season: SeasonDef,
  filter: "all" | "films" | "series",
): string {
  if (filter === "films") return `${season.label} films`;
  if (filter === "series") return `${season.label} series`;
  return `${season.label} picks`;
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** "15 November", for the out-of-season note. */
export function seasonReturnDate(season: SeasonDef): string {
  return `${season.start.day} ${MONTHS[season.start.month - 1]}`;
}

/** "15 November to 5 January", for the out-of-season panel. */
export function seasonReturnStart(season: SeasonDef): string {
  return `${season.start.day} ${MONTHS[season.start.month - 1]} to ${season.end.day} ${
    MONTHS[season.end.month - 1]
  }`;
}

/** The note shown on `?season=<slug>` while its window is closed. */
export function seasonOffSeasonNote(season: SeasonDef): string {
  return `Out of season. ${season.label} returns on ${seasonReturnDate(season)}.`;
}

/** The rails a seasonal page draws under one kind filter, paired by cut. */
export function seasonRailsFor(
  filter: "all" | "films" | "series",
): Array<{ mediaType: SeasonMedia; cut: SeasonCut }> {
  const kinds: SeasonMedia[] = [];
  if (filter !== "series") kinds.push("movie");
  if (filter !== "films") kinds.push("tv");

  const rails: Array<{ mediaType: SeasonMedia; cut: SeasonCut }> = [];
  for (const cut of ["popular", "top-rated"] as const) {
    for (const kind of kinds) rails.push({ mediaType: kind, cut });
  }
  return rails;
}
