import { formatSeasonName, todayIso } from "@/lib/format";
import type { GenreCut } from "@/lib/genres";
import { seasonBySlug, seasonRowId, type SeasonCut, type SeasonMedia } from "@/lib/seasons";
import type {
  CastMember,
  Episode,
  MediaType,
  PersonRef,
  PersonRowId,
  RowId,
  Season,
  SeasonDetail,
  ShelfTitle,
  SimilarRowId,
  TmdbCredential,
  Trailer,
} from "./types";

/**
 * The TMDB client.
 *
 * One adapter for every endpoint the app reads: the trending list behind the
 * shelf, the two discovery rows on `/browse`, catalogue search, and the detail
 * payload a detail page opens. Both credential shapes TMDB issues are supported
 * here — either a v4 JWT in an Authorization header, or a v3 key as a query
 * parameter — and the shape was decided when the key was saved, not guessed per
 * request.
 *
 * Server-only by construction: nothing in this module is imported by a client
 * component, and the credential never becomes a prop. No caller builds a URL;
 * the origin is fixed to `https://api.themoviedb.org/3` and every caller value
 * becomes a `URLSearchParams` entry.
 */

/**
 * The origin every read uses. Fixed, with exactly one exception:
 *
 * `TMDB_API_ROOT` exists so `npm run capture` can point the app at a local stub
 * and photograph search and detail without a real key. Read lazily from operator
 * configuration (never request data), so tests can override it without reloading
 * the module and production never sets it.
 */
function tmdbRoot(): string {
  return (process.env.TMDB_API_ROOT ?? "https://api.themoviedb.org/3").replace(/\/+$/, "");
}
const TRENDING_PATH = "/trending/all/week";
const LANGUAGE = "en-GB";
const TIMEOUT_MS = 8000;
const MAX_TRENDING = 24;
/** A discovery row shows one screenful, not the shelf's full list. */
const BROWSE_LIMIT = 12;
/**
 * The region films are released in, paired with `LANGUAGE`'s en-GB.
 *
 * One constant because two rows now name it, and a film row that said `GB` in
 * one place and `US` in another would be a silent difference in what "upcoming"
 * means rather than a typo.
 */
const REGION = "GB";
export const SEARCH_PAGE_SIZE = 20;
/**
 * TMDB stops paginating at 500. Clamping here rather than trusting the caller
 * keeps `?page=999999` from becoming an upstream error a user reads as ours.
 */
export const MAX_SEARCH_PAGE = 500;

export class TmdbRequestError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`TMDB responded ${status}`);
    this.name = "TmdbRequestError";
    this.status = status;
  }
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asPath(value: unknown): string | null {
  return typeof value === "string" && value.startsWith("/") ? value : null;
}

/** A person id is TMDB's integer, and a title page cannot follow a name alone. */
function asPersonId(value: unknown): number | null {
  const id = asNumber(value);
  return id !== null && Number.isInteger(id) && id > 0 ? id : null;
}

function toPersonRef(raw: unknown): PersonRef | null {
  if (!raw || typeof raw !== "object") return null;
  const person = raw as Record<string, unknown>;
  const id = asPersonId(person.id);
  const name = asString(person.name);
  return id !== null && name ? { id, name } : null;
}

function toPersonRefs(raw: unknown): PersonRef[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .map(toPersonRef)
    .filter((person): person is PersonRef => person !== null);
}

/**
 * A list/search item's `genre_ids`, deduplicated.
 *
 * `undefined` means the payload had no list (keep a cached value); an empty
 * array is a confirmed empty answer. Ids are integers TMDB issued — anything
 * else is dropped rather than repaired, because a genre id is a lookup key.
 */
function toGenreIds(raw: unknown): number[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const ids = raw.filter(
    (value): value is number => typeof value === "number" && Number.isInteger(value) && value > 0,
  );
  return [...new Set(ids)];
}

/**
 * A detail payload's `genres[]`, as names and (when every entry has one) ids.
 *
 * Names are the display vocabulary the app has always cached. Ids are what make
 * a chip a link. They are written together only when the two arrays are aligned:
 * a half-parsed pair would put the wrong destination on a chip, so an entry
 * missing its id degrades the whole list to names, not to a silent shift.
 */
function toDetailGenres(raw: unknown): { genres?: string[]; genreIds?: number[] } {
  if (!Array.isArray(raw)) return {};

  const entries = raw.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const record = entry as Record<string, unknown>;
    const name = asString(record.name);
    if (!name) return [];
    const id = asNumber(record.id);
    return [{ name, id: id !== null && Number.isInteger(id) && id > 0 ? id : null }];
  });

  const names = entries.map((entry) => entry.name);
  const aligned = entries.every((entry) => entry.id !== null);
  // An unaligned payload answers "no ids" explicitly. Omitting them would let a
  // merge keep ids from an older list payload, and the title page pairs names to
  // ids by position — so "Science Fiction" could end up linking to Action.
  return {
    genres: names,
    genreIds: aligned ? entries.map((entry) => entry.id as number) : [],
  };
}

/**
 * A list endpoint's item, as the card component needs it.
 *
 * `fallbackType` is what an endpoint without `media_type` tells us implicitly:
 * `/movie/upcoming` returns films, `/tv/on_the_air` returns series, and
 * `/search/multi` mixes them with people, which we drop.
 */
function toTitle(raw: unknown, fallbackType: MediaType | null = null): ShelfTitle | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  // A row endpoint omits `media_type` and knows what it returns; a search
  // result that names some other kind ("person") is dropped, not relabelled.
  const declared = item.media_type;
  const mediaType =
    declared === "movie" || declared === "tv"
      ? declared
      : declared === undefined || declared === null
        ? fallbackType
        : null;
  const tmdbId = asNumber(item.id);
  if (!mediaType || tmdbId === null) return null;

  const title =
    asString(item.title) ?? asString(item.name) ?? asString(item.original_title) ?? asString(item.original_name);
  if (!title) return null;

  const date = asString(item.release_date) ?? asString(item.first_air_date);
  const year = date && /^\d{4}/.test(date) ? Number(date.slice(0, 4)) : null;

  return {
    tmdbId,
    mediaType,
    title,
    overview: asString(item.overview) ?? "",
    posterPath: asPath(item.poster_path),
    backdropPath: asPath(item.backdrop_path),
    year,
    voteAverage: asNumber(item.vote_average),
    genreIds: toGenreIds(item.genre_ids),
  };
}

/** A credential kind that travels in a query string never appears in a URL we log. */
function buildUrl(
  path: string,
  params: Record<string, string | number>,
  credential: TmdbCredential,
): URL {
  const url = new URL(`${tmdbRoot()}${path}`);
  url.searchParams.set("language", LANGUAGE);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  if (credential.kind === "key") url.searchParams.set("api_key", credential.value);
  return url;
}

async function requestJson<T>(
  path: string,
  params: Record<string, string | number>,
  credential: TmdbCredential,
  fetchImpl: typeof fetch,
): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (credential.kind === "bearer") headers.Authorization = `Bearer ${credential.value}`;

  const response = await fetchImpl(buildUrl(path, params, credential), {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });

  if (!response.ok) throw new TmdbRequestError(response.status);
  return (await response.json()) as T;
}

export type RowSpec = {
  id: RowId;
  path: string;
  /** Optional secondary endpoint tried only when `path` yields no usable titles. */
  fallbackPath?: string;
  /** `null` only for trending, whose items carry their own `media_type`. */
  mediaType: MediaType | null;
  params: Record<string, string>;
  limit: number;
  /**
   * Person credits answer `cast`/`crew` arrays instead of `results`. `crew`
   * keeps only directing and creating credits, which is the "More from …" lens.
   */
  select?: "cast" | "crew";
  /** TMDB genre ids dropped from this row before ranking/limiting. */
  excludeGenreIds?: ReadonlySet<number>;
  /** Rank entries by popularity boosted by log vote count before limiting. */
  rankByPopularityAndVotes?: boolean;
};

/** Non-scripted TV genres dropped from the "Airing this week" shelf. */
const AIRING_EXCLUDED_GENRES = new Set([10763, 10764, 10766, 10767]); // News, Reality, Soap, Talk
/** Non-acting genres dropped from a person's "More with …" cast rail. */
const CAST_EXCLUDED_GENRES = new Set([99, 10763, 10764, 10766, 10767]); // Documentary, News, Reality, Soap, Talk

/**
 * Every list the app renders, and the fixed cache row it lands in.
 *
 * The ids are also `shelf.id` values, so this table owns every fixed row id. A
 * genre row is not listed here: its id is built from the catalogue
 * (`genre:<kind>:<id>:<sort>`) and parsed by `rowSpecFor`. `scripts/seed.mjs`
 * repeats both sets of literals in SQL, and the capture's row count is what
 * catches a mismatch.
 *
 * A row carries no label: the heading depends on the kind filter ("Popular this
 * week" vs "Popular films this week"), so the label belongs to the section table
 * the seam maps a filter onto, not to the endpoint.
 */
export const ROW_SPECS: readonly RowSpec[] = [
  {
    id: "trending-week",
    path: TRENDING_PATH,
    mediaType: null,
    params: {},
    limit: MAX_TRENDING,
  },
  // The kind-filtered editions of the shelf row. `/trending/all/week` is the
  // only list that is already mixed; these two are how "Films" and "Series"
  // stay honest instead of filtering one row and hiding the others.
  {
    id: "trending-movie-week",
    path: "/trending/movie/week",
    mediaType: "movie",
    params: {},
    limit: MAX_TRENDING,
  },
  {
    id: "trending-tv-week",
    path: "/trending/tv/week",
    mediaType: "tv",
    params: {},
    limit: MAX_TRENDING,
  },
  {
    id: "films-upcoming",
    path: "/movie/upcoming",
    // TMDB's upcoming list needs a region to mean "soon where I am"; the app's
    // language is en-GB, so the region follows it rather than defaulting to US.
    mediaType: "movie",
    params: { region: REGION },
    limit: BROWSE_LIMIT,
  },
  {
    id: "series-on-air",
    path: "/tv/on_the_air",
    mediaType: "tv",
    params: {},
    limit: BROWSE_LIMIT,
    excludeGenreIds: AIRING_EXCLUDED_GENRES,
    rankByPopularityAndVotes: true,
  },
];

/** The one shape a genre row id can have; anything else is a bug, not a page. */
const GENRE_ROW_PATTERN = /^genre:(movie|tv):(\d+):(popular|upcoming|top-rated|hidden-gems)$/;

/**
 * A genre row's `/discover` request.
 *
 * The film and TV vocabularies take the same parameters except the date field:
 * films filter on `primary_release_date`, series on `first_air_date`. Popular
 * has no date filter at all. `region` is the app's en-GB choice; the rows print
 * no dates, so nothing depends on TMDB interpreting it as a UK release window.
 *
 * `top-rated` orders by rating with a vote floor so a handful of votes cannot
 * top the rail; `hidden-gems` narrows to well-rated titles with modest vote
 * counts. `today` is the UTC day, so a test can pin it without a clock.
 */
function genreRowSpec(id: RowId, today: string): RowSpec | null {
  const match = GENRE_ROW_PATTERN.exec(id);
  if (!match) return null;

  const mediaType = match[1] as MediaType;
  // The pattern admits digits only; `Number("0")` is the one value it cannot
  // promise is a real genre id.
  const genreId = Number(match[2]);
  const cut = match[3] as GenreCut;
  if (genreId <= 0) return null;

  const params: Record<string, string> = {
    with_genres: String(genreId),
    sort_by: cut === "top-rated" || cut === "hidden-gems" ? "vote_average.desc" : "popularity.desc",
    include_adult: "false",
  };
  if (mediaType === "movie") params.region = REGION;
  if (cut === "upcoming") {
    params[mediaType === "movie" ? "primary_release_date.gte" : "first_air_date.gte"] = today;
  }
  if (cut === "top-rated") params["vote_count.gte"] = "100";
  if (cut === "hidden-gems") {
    params["vote_count.gte"] = "50";
    params["vote_count.lte"] = "500";
    params["vote_average.gte"] = "6.5";
  }

  return {
    id,
    path: `/discover/${mediaType}`,
    mediaType,
    params,
    limit: BROWSE_LIMIT,
  };
}

/**
 * A seasonal row's `/discover` request.
 *
 * The slug is allowlisted by the catalogue lookup before any parameter is
 * built, and the keyword id comes from the code-owned season table rather than
 * the row id, so a hand-edited URL cannot inject a parameter. Seasonal rows use
 * the catalogue's verified keyword plus a vote floor; popular orders by
 * popularity and top-rated by rating.
 */
const SEASON_ROW_PATTERN = /^season:(christmas|halloween|valentines|summer):(movie|tv):(popular|top-rated)$/;

function seasonRowSpec(id: RowId): RowSpec | null {
  const match = SEASON_ROW_PATTERN.exec(id);
  if (!match) return null;

  const season = seasonBySlug(match[1]);
  if (!season) return null;
  const mediaType = match[2] as SeasonMedia;
  const cut = match[3] as SeasonCut;

  const params: Record<string, string> = {
    with_keywords: String(season.keywordId),
    sort_by: cut === "top-rated" ? "vote_average.desc" : "popularity.desc",
    include_adult: "false",
    "vote_count.gte": cut === "top-rated" ? "100" : "50",
    "vote_average.gte": cut === "top-rated" ? "6.5" : "5",
  };
  if (mediaType === "movie") params.region = REGION;

  return {
    id,
    path: `/discover/${mediaType}`,
    mediaType,
    params,
    limit: BROWSE_LIMIT,
  };
}

/** The title page's "More like this" row: TMDB recommendations, falling back to similar. */
const SIMILAR_ROW_PATTERN = /^similar:(movie|tv):(\d+)$/;
/** A person's combined credits, narrowed by the lens the rail asks for. */
const PERSON_ROW_PATTERN = /^person:(\d+):(cast|crew)$/;

export function similarRowId(mediaType: MediaType, tmdbId: number): SimilarRowId {
  return `similar:${mediaType}:${tmdbId}`;
}

export function personRowId(personId: number, lens: "cast" | "crew"): PersonRowId {
  return `person:${personId}:${lens}`;
}

function similarRowSpec(id: RowId): RowSpec | null {
  const match = SIMILAR_ROW_PATTERN.exec(id);
  if (!match) return null;

  const mediaType = match[1] as MediaType;
  const tmdbId = Number(match[2]);
  if (!Number.isInteger(tmdbId) || tmdbId <= 0) return null;

  return {
    id,
    path: `/${mediaType}/${tmdbId}/recommendations`,
    fallbackPath: `/${mediaType}/${tmdbId}/similar`,
    mediaType,
    params: {},
    limit: BROWSE_LIMIT,
  };
}

/**
 * One person's combined credits.
 *
 * `/combined_credits` answers films and series in one call, and every entry
 * carries its own `media_type`, so unlike a list endpoint there is no fallback
 * type to supply. Cast is the acting lens; crew is filtered when it is read.
 */
function personRowSpec(id: RowId): RowSpec | null {
  const match = PERSON_ROW_PATTERN.exec(id);
  if (!match) return null;

  const personId = Number(match[1]);
  if (!Number.isInteger(personId) || personId <= 0) return null;
  const select = match[2] as "cast" | "crew";

  return {
    id,
    path: `/person/${personId}/combined_credits`,
    mediaType: null,
    params: {},
    limit: BROWSE_LIMIT,
    select,
  };
}

/**
 * The row's endpoint, fixed or parameterised.
 *
 * Only internal code builds a genre or title rail id, but the parse still
 * validates it: a malformed id must be a loud bug, not an `/discover` call with
 * garbage parameters.
 */
export function rowSpecFor(id: RowId, today: string = todayIso()): RowSpec {
  const fixed = ROW_SPECS.find((candidate) => candidate.id === id);
  if (fixed) return fixed;

  const genre = genreRowSpec(id, today);
  if (genre) return genre;

  const season = seasonRowSpec(id);
  if (season) return season;

  const similar = similarRowSpec(id);
  if (similar) return similar;

  const person = personRowSpec(id);
  if (person) return person;

  throw new Error(`Unknown metadata row: ${id}`);
}

/**
 * The two crew jobs a "More from …" rail follows.
 *
 * A film's director and a series' creator are the stable, title-level credits;
 * an episode director is not. TMDB reports a creator in a person's crew
 * credits as `Creator` (or `Director` when they also directed), so both are
 * accepted and the rest of the crew is dropped.
 */
const DIRECTING_JOBS = new Set(["Director", "Creator"]);

function isDirectingCredit(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const job = (value as Record<string, unknown>).job;
  return typeof job === "string" && DIRECTING_JOBS.has(job);
}

/** Popularity first, so a long filmography leads with the titles people know. */
function byPopularity(a: unknown, b: unknown): number {
  const left = a && typeof a === "object" ? asNumber((a as Record<string, unknown>).popularity) ?? 0 : 0;
  const right = b && typeof b === "object" ? asNumber((b as Record<string, unknown>).popularity) ?? 0 : 0;
  return right - left;
}

/**
 * Character labels that mark a self/talk/host appearance rather than an acting
 * role, without matching real roles like "Ghost", "Hostage" or "Self-Made Man".
 */
const SELF_OR_GUEST_CHARACTER =
  /^(?:self|himself|herself|themselves|host|co-host|guest|guest host|panelist|contestant)(?:\s*(?:$|[(\/,]|-\s))/i;

function hasExcludedGenre(value: unknown, excluded: ReadonlySet<number>): boolean {
  if (!value || typeof value !== "object") return false;
  const genreIds = (value as Record<string, unknown>).genre_ids;
  if (!Array.isArray(genreIds)) return false;
  return genreIds.some((id) => typeof id === "number" && excluded.has(id));
}

function isActingCastCredit(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  if (hasExcludedGenre(value, CAST_EXCLUDED_GENRES)) return false;

  const record = value as Record<string, unknown>;
  const rawCharacter = typeof record.character === "string" ? record.character.trim() : null;
  if (rawCharacter && SELF_OR_GUEST_CHARACTER.test(rawCharacter)) return false;

  if (record.media_type === "tv" && rawCharacter === "") {
    const episodeCount = asNumber(record.episode_count);
    if (episodeCount === null || episodeCount <= 2) return false;
  }

  return true;
}

/** Popularity boosted by log vote count, so known titles lead a rail. */
function popularityVoteScore(value: unknown): number {
  if (!value || typeof value !== "object") return 0;
  const record = value as Record<string, unknown>;
  const popularity = asNumber(record.popularity) ?? 0;
  const voteCount = Math.max(0, asNumber(record.vote_count) ?? 0);
  return popularity * Math.log10(voteCount + 10);
}

function byPopularityAndVotes(a: unknown, b: unknown): number {
  return popularityVoteScore(b) - popularityVoteScore(a);
}

function toTitlesFromBody(body: Record<string, unknown>, spec: RowSpec): ShelfTitle[] {
  let raw = spec.select
    ? Array.isArray(body[spec.select])
      ? [...(body[spec.select] as unknown[])]
      : []
    : Array.isArray(body.results)
      ? [...(body.results as unknown[])]
      : [];

  if (spec.select === "crew") {
    raw = raw.filter(isDirectingCredit).sort(byPopularity);
  } else if (spec.select === "cast") {
    raw = raw.filter(isActingCastCredit).sort(byPopularityAndVotes);
  } else {
    if (spec.excludeGenreIds) {
      const excluded = spec.excludeGenreIds;
      raw = raw.filter((entry) => !hasExcludedGenre(entry, excluded));
    }
    if (spec.rankByPopularityAndVotes) {
      raw.sort(byPopularityAndVotes);
    }
  }

  const seen = new Set<string>();
  const titles: ShelfTitle[] = [];
  for (const entry of raw) {
    const title = toTitle(entry, spec.mediaType);
    if (!title) continue;
    const key = `${title.mediaType}:${title.tmdbId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    titles.push(title);
    if (titles.length === spec.limit) break;
  }
  return titles;
}

/**
 * One list endpoint's titles, or a person's credits narrowed to one lens.
 *
 * A person can be credited twice on the same title (two roles, or an acting and
 * a directing credit), and the combined endpoint sometimes lists the same title
 * twice. The rail is a set of posters, so the first occurrence wins instead of
 * drawing the same card twice.
 */
async function fetchList(
  credential: TmdbCredential,
  spec: RowSpec,
  fetchImpl: typeof fetch,
): Promise<ShelfTitle[]> {
  const body = await requestJson<Record<string, unknown>>(spec.path, spec.params, credential, fetchImpl);
  const titles = toTitlesFromBody(body, spec);
  if (titles.length > 0 || !spec.fallbackPath) return titles;

  const fallbackBody = await requestJson<Record<string, unknown>>(
    spec.fallbackPath,
    spec.params,
    credential,
    fetchImpl,
  );
  return toTitlesFromBody(fallbackBody, spec);
}

export function fetchTrending(
  credential: TmdbCredential,
  fetchImpl: typeof fetch = fetch,
): Promise<ShelfTitle[]> {
  return fetchList(credential, rowSpecFor("trending-week"), fetchImpl);
}

export function fetchRow(
  credential: TmdbCredential,
  id: RowId,
  fetchImpl: typeof fetch = fetch,
): Promise<ShelfTitle[]> {
  return fetchList(credential, rowSpecFor(id), fetchImpl);
}

export type SearchResponse = {
  titles: ShelfTitle[];
  page: number;
  totalPages: number;
};

/**
 * Catalogue search. `/search/multi` because a family looking for "Dune" does
 * not know or care whether it is a film or a series; people results are dropped.
 */
export async function fetchSearch(
  credential: TmdbCredential,
  { query, page, kind = "multi" }: { query: string; page: number; kind?: "multi" | "movie" | "tv" },
  fetchImpl: typeof fetch = fetch,
): Promise<SearchResponse> {
  const safePage = Math.min(Math.max(1, Math.trunc(page)), MAX_SEARCH_PAGE);
  const body = await requestJson<{ page?: unknown; total_pages?: unknown; results?: unknown }>(
    `/search/${kind}`,
    { query, page: safePage, include_adult: "false" },
    credential,
    fetchImpl,
  );

  const results = Array.isArray(body.results) ? body.results : [];
  const fallbackType: MediaType | null = kind === "multi" ? null : kind;
  const seen = new Set<string>();
  const titles: ShelfTitle[] = [];
  for (const item of results) {
    const title = toTitle(item, fallbackType);
    if (!title) continue;
    const key = `${title.mediaType}:${title.tmdbId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    titles.push(title);
    if (titles.length === SEARCH_PAGE_SIZE) break;
  }

  const reportedTotal = asNumber(body.total_pages) ?? safePage;
  return {
    titles,
    page: safePage,
    totalPages: Math.min(Math.max(1, Math.trunc(reportedTotal)), MAX_SEARCH_PAGE),
  };
}

/** Fields a detail visit adds, and nothing else: the card fields are already here. */
function withoutUndefined(value: Record<string, unknown>): Partial<ShelfTitle> {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as Partial<ShelfTitle>;
}

const TRAILER_TYPES: readonly Trailer["type"][] = ["Trailer", "Teaser", "Clip"];
type TrailerType = Trailer["type"];

/**
 * A YouTube id is eleven characters from a fixed alphabet. That is also the
 * security boundary for the embed: the key is interpolated into an iframe URL,
 * so nothing else is allowed to reach it — a malformed key is dropped, not
 * escaped. TMDB's `videos` payload is not trusted to be well formed.
 */
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

type RankedTrailer = Trailer & { official: boolean; size: number };

function isTrailerType(value: string): value is TrailerType {
  return (TRAILER_TYPES as readonly string[]).includes(value);
}

/**
 * The playable videos a title page may offer, best first, capped at three.
 *
 * A title can carry trailers, teasers and clips from several sites. Only
 * YouTube can be embedded here; only the three trailer-ish types belong under a
 * control that says "Trailer". Official videos sort before the rest, then the
 * type, then TMDB's resolution — so a second official trailer beats a
 * non-official teaser. `sort` is stable, which keeps TMDB's order on ties.
 *
 * `undefined` means the payload did not include `videos` (keep whatever the
 * cache had); `[]` means it did, and there is nothing playable (clear it).
 */
function toTrailers(raw: unknown): Trailer[] | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const results = (raw as Record<string, unknown>).results;
  if (!Array.isArray(results)) return undefined;

  const ranked: RankedTrailer[] = [];
  for (const entry of results) {
    if (!entry || typeof entry !== "object") continue;
    const video = entry as Record<string, unknown>;
    const site = asString(video.site);
    const key = asString(video.key);
    const type = asString(video.type);
    if (!site || site.toLowerCase() !== "youtube") continue;
    if (!key || !YOUTUBE_ID.test(key)) continue;
    if (!type || !isTrailerType(type)) continue;

    ranked.push({
      key,
      // TMDB always names a video; the type is the honest fallback if it does not.
      name: asString(video.name) ?? type,
      type,
      official: video.official === true,
      size: asNumber(video.size) ?? 0,
    });
  }

  const priority: Record<TrailerType, number> = { Trailer: 0, Teaser: 1, Clip: 2 };
  ranked.sort(
    (a, b) =>
      Number(b.official) - Number(a.official) ||
      priority[a.type] - priority[b.type] ||
      b.size - a.size,
  );

  const seenKeys = new Set<string>();
  const unique: Trailer[] = [];
  for (const { key, name, type } of ranked) {
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    unique.push({ key, name, type });
    if (unique.length === 3) break;
  }
  return unique;
}

/**
 * The season list a series carries in its base detail payload.
 *
 * TMDB returns `seasons` on every `/tv/{id}` response, so the title page can
 * name the series' structure without a second call. Episodes stay out: they are
 * one call per season, and the season route is where that call belongs.
 *
 * `undefined` means the payload had no `seasons` (keep what the cache had);
 * `[]` means it had an empty list (clear it) — the same rule `genres` follows.
 */
function toSeasons(raw: unknown): Season[] | undefined {
  if (!Array.isArray(raw)) return undefined;

  const seen = new Set<number>();
  const seasons: Season[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const season = entry as Record<string, unknown>;
    // A season number is an integer TMDB issued; anything else is a payload we
    // cannot key a route or a cache row on, so it is dropped rather than fixed.
    const number = asNumber(season.season_number);
    if (number === null || !Number.isInteger(number) || number < 0) continue;
    if (seen.has(number)) continue;
    seen.add(number);

    const airDate = asString(season.air_date);
    seasons.push({
      number,
      name: asString(season.name) ?? formatSeasonName(number),
      episodeCount: asNumber(season.episode_count) ?? 0,
      airYear: airDate && /^\d{4}/.test(airDate) ? Number(airDate.slice(0, 4)) : null,
      posterPath: asPath(season.poster_path),
    });
  }

  // Season 0 is reference, not the first season: it sorts last instead of
  // leading the list of a show nobody has watched from the pilot.
  const rank = (number: number) => (number === 0 ? Number.MAX_SAFE_INTEGER : number);
  seasons.sort((a, b) => rank(a.number) - rank(b.number));
  return seasons;
}

function isEpisode(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object";
}

/**
 * One season's payload, parsed field by field.
 *
 * The episode list is what the season route exists for, so an entry without a
 * usable number is dropped rather than rendered as an unnamed row. `runtime`
 * and `air_date` are optional in TMDB's own data — an unaired episode has no
 * runtime — and a missing one must not cost the whole list.
 */
export function parseSeasonDetail(raw: unknown, seasonNumber: number): SeasonDetail {
  const item = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const rawEpisodes = Array.isArray(item.episodes) ? item.episodes : [];

  const seen = new Set<number>();
  const episodes: Episode[] = [];
  for (const entry of rawEpisodes) {
    if (!isEpisode(entry)) continue;
    const number = asNumber(entry.episode_number);
    if (number === null || !Number.isInteger(number) || number < 1) continue;
    if (seen.has(number)) continue;
    seen.add(number);

    const airDate = asString(entry.air_date);
    episodes.push({
      number,
      name: asString(entry.name) ?? `Episode ${number}`,
      airDate: airDate && /^\d{4}-\d{2}-\d{2}$/.test(airDate) ? airDate : null,
      runtimeMinutes: asNumber(entry.runtime),
      stillPath: asPath(entry.still_path),
      overview: asString(entry.overview),
    });
  }

  // TMDB occasionally returns episodes out of order for a mid-season payload;
  // the list is read in broadcast order or it is not a list.
  episodes.sort((a, b) => a.number - b.number);

  return {
    seasonNumber,
    name: asString(item.name) ?? formatSeasonName(seasonNumber),
    overview: asString(item.overview),
    episodes,
    posterPath: asPath(item.poster_path),
    airDate: asString(item.air_date),
  };
}

/**
 * A detail payload, parsed field by field.
 *
 * Every field is optional on the way out: TMDB omits `runtime` for an unreleased
 * film and `number_of_seasons` for a film, and one missing field must not cost
 * the whole page. The cache merge makes "absent" mean "keep what we had".
 */
export function parseTitleDetail(raw: unknown, mediaType: MediaType, tmdbId: number): Partial<ShelfTitle> {
  if (!raw || typeof raw !== "object") return {};
  const item = raw as Record<string, unknown>;

  const title =
    asString(item.title) ?? asString(item.name) ?? asString(item.original_title) ?? asString(item.original_name);
  const date = asString(item.release_date) ?? asString(item.first_air_date);
  const credits = item.credits && typeof item.credits === "object" ? (item.credits as Record<string, unknown>) : null;
  const cast = credits && Array.isArray(credits.cast) ? credits.cast : null;
  const crew = credits && Array.isArray(credits.crew) ? credits.crew : null;
  // Billing order: the first director TMDB names is the one the rail follows.
  // A film can have co-directors; one heading with one name is still true, and
  // their joint credits appear on the same person row.
  const director = crew
    ? crew
        .filter(isDirectingCredit)
        .map(toPersonRef)
        .find((person): person is PersonRef => person !== null) ?? null
    : null;
  // `created_by` rides every `/tv/{id}` payload, like `seasons`. A payload
  // cached before this was read has no key, which is why the field is optional.
  const creators = toPersonRefs(item.created_by);
  const detailGenres = toDetailGenres(item.genres);
  // `external_ids` rides the same response, so a Sonarr lookup can be matched on
  // TVDB id instead of trusting the first result. It is absent on payloads
  // cached before this existed, which is why the field is optional.
  const external = item.external_ids && typeof item.external_ids === "object" ? (item.external_ids as Record<string, unknown>) : null;
  const tvdbId = external ? asNumber(external.tvdb_id) : null;

  return withoutUndefined({
    tmdbId,
    mediaType,
    ...(title ? { title } : {}),
    ...(typeof item.overview === "string" ? { overview: item.overview } : {}),
    ...(asPath(item.poster_path) ? { posterPath: asPath(item.poster_path) } : {}),
    ...(asPath(item.backdrop_path) ? { backdropPath: asPath(item.backdrop_path) } : {}),
    ...(date && /^\d{4}/.test(date) ? { year: Number(date.slice(0, 4)) } : {}),
    ...(asNumber(item.vote_average) !== null ? { voteAverage: asNumber(item.vote_average) } : {}),
    tagline: asString(item.tagline),
    runtimeMinutes: mediaType === "movie" ? asNumber(item.runtime) : undefined,
    seasonCount: mediaType === "tv" ? asNumber(item.number_of_seasons) : undefined,
    episodeCount: mediaType === "tv" ? asNumber(item.number_of_episodes) : undefined,
    // Series only. `seasons` is already in the base payload, so this costs no
    // extra call — and it is deliberately absent from `hasDetailPayload`, which
    // would mass-refetch every cached series to gain a list the TTL was about
    // to deliver anyway.
    seasons: mediaType === "tv" ? toSeasons(item.seasons) : undefined,
    status: asString(item.status),
    ...detailGenres,
    cast: cast
      ? cast
          .map((member): CastMember | null => {
            if (!member || typeof member !== "object") return null;
            const record = member as Record<string, unknown>;
            const name = asString(record.name);
            if (!name) return null;
            const id = asPersonId(record.id);
            return {
              ...(id !== null ? { id } : {}),
              name,
              character: asString(record.character),
              profilePath: asPath(record.profile_path),
            };
          })
          .filter((member): member is CastMember => member !== null)
          .slice(0, 6)
      : undefined,
    // `undefined` keeps an older cached value; `null` is a payload that had a
    // credits block and named no director, which is a confirmed answer.
    ...(mediaType === "movie" && crew ? { director } : {}),
    ...(mediaType === "tv" && creators !== undefined ? { creators } : {}),
    trailers: toTrailers(item.videos),
    ...(external ? { externalIds: { tvdbId } } : {}),
  });
}

export async function fetchTitleDetail(
  credential: TmdbCredential,
  { mediaType, tmdbId }: { mediaType: MediaType; tmdbId: number },
  fetchImpl: typeof fetch = fetch,
): Promise<Partial<ShelfTitle>> {
  const body = await requestJson<unknown>(
    `/${mediaType}/${tmdbId}`,
    { append_to_response: "credits,external_ids,videos" },
    credential,
    fetchImpl,
  );
  return parseTitleDetail(body, mediaType, tmdbId);
}

/**
 * One season's episodes.
 *
 * A separate endpoint, not an `append_to_response`: the season list rides the
 * title payload because TMDB puts it there for free, but episodes are one call
 * per season, and a series with twenty seasons must not turn one page render
 * into twenty requests. The caller has already proven the season number exists
 * in the cached title, so this function cannot be walked by a URL.
 */
export async function fetchSeason(
  credential: TmdbCredential,
  { tmdbId, seasonNumber }: { tmdbId: number; seasonNumber: number },
  fetchImpl: typeof fetch = fetch,
): Promise<SeasonDetail> {
  const body = await requestJson<unknown>(
    `/tv/${tmdbId}/season/${seasonNumber}`,
    {},
    credential,
    fetchImpl,
  );
  return parseSeasonDetail(body, seasonNumber);
}