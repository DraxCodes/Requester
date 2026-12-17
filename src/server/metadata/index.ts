import { filterHref, type BrowseFilter } from "@/lib/browse-filter";
import { todayIso } from "@/lib/format";
import { searchVariants } from "@/lib/search";
import {
  genreBySlug,
  genreKindFor,
  genreRailLabel,
  genreRailSpecs,
  genreRowId,
  type GenreCut,
  type GenreMedia,
  type GenreSort,
} from "@/lib/genres";
import {
  activeSeasons,
  seasonBySlug,
  seasonPreviewLabel,
  seasonRailLabel,
  seasonRailsFor,
  seasonRowId,
  type SeasonCut,
  type SeasonDef,
  type SeasonMedia,
} from "@/lib/seasons";
import { readTmdbCredential } from "@/server/settings";
import {
  mergeTitlePayload,
  readCachedTitles,
  readRowSnapshot,
  readSeason,
  readTitle,
  SEASON_TTL_MS,
  SHELF_TTL_MS,
  writeRowSnapshot,
  writeSeason,
  writeTitle,
} from "./cache";
import {
  fetchRow,
  fetchSearch,
  fetchSeason,
  fetchTitleDetail,
  MAX_SEARCH_PAGE,
  personRowId,
  similarRowId,
  TmdbRequestError,
} from "./tmdb";
import type {
  BrowseSection,
  DetailResult,
  MediaType,
  PersonRef,
  TmdbCredential,
  RowId,
  SearchResult,
  SeasonDetail,
  SeasonResult,
  ShelfResult,
  ShelfTitle,
  TitleRail,
} from "./types";

export { clearRowSnapshots } from "./cache";
export {
  fetchRow,
  fetchSearch,
  fetchSeason,
  fetchTitleDetail,
  fetchTrending,
  parseSeasonDetail,
  personRowId,
  rowSpecFor,
  ROW_SPECS,
  similarRowId,
  TmdbRequestError,
} from "./tmdb";
export type {
  BrowseSection,
  CastMember,
  DetailResult,
  DetailState,
  Episode,
  MediaType,
  PersonRef,
  RowId,
  SearchResult,
  Season,
  SeasonDetail,
  SeasonResult,
  SeasonState,
  SectionId,
  ShelfResult,
  ShelfState,
  ShelfTitle,
  TitleRail,
  TitleRailId,
  TmdbCredential,
  Trailer,
} from "./types";

/**
 * The metadata seam: four functions, and everything below them.
 *
 * Inside: the credential choice, URL building, the timeout, the fixed origin,
 * per-row TTL, stale-on-error, payload validation and the detail merge. No
 * caller builds a TMDB URL, sees a credential, or knows a cache row id. That is
 * the depth the shelf already had, and it is the property a browse page must
 * not delete by assembling its own fetch.
 */

function describeFailure(error: unknown): string {
  // Never log the request URL: a v3 credential travels in its query string.
  return error instanceof TmdbRequestError
    ? `status ${error.status}`
    : error instanceof Error
      ? error.name
      : "unknown error";
}

/** Deduplicates concurrent cold fetches for the same row across parallel renders. */
const inFlightRows = new Map<string, Promise<ShelfResult>>();

/**
 * One list, from cache when it is fresh, from TMDB when it is not.
 *
 * The order of preference is deliberate: a good cache beats a network call, and
 * a stale cache beats an error screen. `force` is the "try again" path, which
 * bypasses freshness but still falls back to the saved list if the fetch fails.
 */
export async function getRow(
  rowId: RowId,
  { force = false, allowEmpty = false }: { force?: boolean; allowEmpty?: boolean } = {},
): Promise<ShelfResult> {
  const snapshot = readRowSnapshot(rowId);
  const cached = snapshot ? readCachedTitles(snapshot.items) : [];
  const complete =
    snapshot !== null &&
    cached.length === snapshot.items.length &&
    (allowEmpty || cached.length > 0);
  const fresh =
    snapshot !== null && complete && Date.now() - snapshot.fetchedAt.getTime() < SHELF_TTL_MS;

  if (fresh && !force) {
    return { titles: cached, fetchedAt: snapshot.fetchedAt, state: "fresh" };
  }

  const credential = readTmdbCredential();
  if (!credential) {
    return cached.length > 0
      ? { titles: cached, fetchedAt: snapshot?.fetchedAt ?? null, state: "stale" }
      : { titles: [], fetchedAt: snapshot?.fetchedAt ?? null, state: "unconfigured" };
  }

  const flightKey = `${rowId}:${allowEmpty ? "1" : "0"}`;
  const existing = inFlightRows.get(flightKey);
  if (existing) return existing;

  const pending = (async (): Promise<ShelfResult> => {
    try {
      const titles = await fetchRow(credential, rowId);
      if (titles.length === 0) {
        // A required row treats an empty answer as a failed fetch; an optional
        // or empty-allowed rail caches the confirmed empty snapshot so it is not
        // refetched on every render.
        if (allowEmpty) {
          const fetchedAt = new Date();
          writeRowSnapshot(rowId, [], fetchedAt);
          return { titles: [], fetchedAt, state: "fresh" };
        }
        throw new Error("TMDB returned no usable titles");
      }

      const fetchedAt = new Date();
      writeRowSnapshot(rowId, titles, fetchedAt);
      return { titles, fetchedAt, state: "fresh" };
    } catch (error) {
      process.stderr.write(
        `[requester] TMDB fetch failed (${rowId}, ${describeFailure(error)}); ${
          cached.length > 0 ? "showing the last saved list" : "the list is empty"
        }.\n`,
      );

      return cached.length > 0
        ? { titles: cached, fetchedAt: snapshot?.fetchedAt ?? null, state: "stale" }
        : { titles: [], fetchedAt: snapshot?.fetchedAt ?? null, state: "error" };
    }
  })().finally(() => {
    if (inFlightRows.get(flightKey) === pending) inFlightRows.delete(flightKey);
  });

  inFlightRows.set(flightKey, pending);
  return pending;
}

/**
 * One rail a page has asked for, before its row is resolved: what to call it,
 * which `shelf` row backs it, and which section of the page it is.
 *
 * `optional` marks a rail whose emptiness is an answer rather than a failure:
 * the seam asks TMDB without turning an empty result into an error, and drops
 * an empty or thin rail when its neighbours have something to show.
 * `allowEmpty` lets a row cache a confirmed empty answer without treating it as
 * a TMDB error (e.g. `upcoming` genre rails and seasonal rails).
 */
type SectionSpec = {
  id: BrowseSection["id"];
  rowId: RowId;
  label: string;
  optional?: boolean;
  allowEmpty?: boolean;
  href?: string;
};

/**
 * The rails each kind filter shows, in the order they are drawn.
 *
 * Two of the three rows exist in one kind only — TMDB has no "shows in cinemas"
 * and no "films airing" — so a filter does not narrow them, it drops them. The
 * popular rail is the one list with a genuine argument, so it re-sources to
 * `/trending/movie/week` or `/trending/tv/week` rather than filtering.
 *
 * This table is also the only place the headings are written: a label that
 * disagreed with the endpoint behind it would be a sentence the page cannot
 * keep.
 */
const BROWSE_SECTIONS: Record<BrowseFilter, readonly SectionSpec[]> = {
  all: [
    { id: "popular", rowId: "trending-week", label: "Popular this week" },
    { id: "cinemas", rowId: "films-upcoming", label: "Films in cinemas soon" },
    { id: "airing", rowId: "series-on-air", label: "Airing this week" },
  ],
  films: [
    { id: "popular", rowId: "trending-movie-week", label: "Popular films this week" },
    { id: "cinemas", rowId: "films-upcoming", label: "Films in cinemas soon" },
  ],
  series: [
    { id: "popular", rowId: "trending-tv-week", label: "Popular series this week" },
    { id: "airing", rowId: "series-on-air", label: "Airing this week" },
  ],
};

/**
 * Every rail one page shows, resolved together.
 *
 * Each row is resolved independently, so one dead endpoint costs one rail rather
 * than the page: a cold render makes up to three calls, and a stale rail still
 * renders while its neighbours are fresh.
 *
 * A genre page reuses the same resolution: its `(genre, kind, sort)` rows are
 * ordinary `shelf` snapshots behind a parameterised id. An empty result means
 * the chosen kind has no counterpart in that genre (Horror has films, not
 * series), which the page explains rather than dressing up as a failure.
 */
export async function getBrowseSections({
  filter = "all",
  genre = null,
  sort = "popular",
  season = null,
  withSeasonPreview = false,
  now = new Date(),
  force = false,
}: {
  filter?: BrowseFilter;
  genre?: string | null;
  sort?: GenreSort;
  /** A seasonal collection slug; off-season it resolves to no rails. */
  season?: string | null;
  /** The default browse page asks for one preview rail of the active season. */
  withSeasonPreview?: boolean;
  /** Injectable clock, so the seasonal window is testable. */
  now?: Date;
  force?: boolean;
} = {}): Promise<BrowseSection[]> {
  const definition = genreBySlug(genre);
  const seasonDef = seasonBySlug(season);
  if (seasonDef) {
    // Off-season is a closed window, not an error: no upstream call and no
    // cached seasonal row may leak into a page the calendar says is out of
    // season. The page explains the window and offers the way back.
    if (!activeSeasons(now).some((candidate) => candidate.slug === seasonDef.slug)) return [];
    const specs: SectionSpec[] = seasonRailsFor(filter).map(({ mediaType, cut }) => ({
      id: `season-${mediaType === "movie" ? "films" : "series"}-${cut}` as BrowseSection["id"],
      rowId: seasonRowId(seasonDef.slug, mediaType, cut),
      label: seasonRailLabel(seasonDef, mediaType, cut),
      optional: cut === "top-rated",
      allowEmpty: true,
    }));
    return resolveSections(specs, force, { dropOptional: true });
  }

  if (definition) {
    // `genreRailSpecs` is the same answer the page's subtitle and missing-kind
    // panel use, so the sentence and the rows cannot disagree about which kinds
    // and cuts this genre draws.
    const specs: SectionSpec[] = genreRailSpecs(definition, filter, sort).map(({ mediaType, cut }) => ({
      id: `genre-${mediaType === "movie" ? "films" : "series"}-${cut}` as BrowseSection["id"],
      rowId: genreRowId(mediaType, genreKindFor(definition, mediaType)!.id, cut),
      label: genreRailLabel(definition, mediaType, cut),
      optional: cut !== "popular" && cut !== "upcoming",
      allowEmpty: cut !== "popular",
    }));
    return resolveSections(specs, force, { dropOptional: true });
  }

  const previewSeason = withSeasonPreview ? activeSeasons(now)[0] : undefined;
  if (!previewSeason) return resolveSections(BROWSE_SECTIONS[filter], force);

  const mediaType: SeasonMedia = filter === "series" ? "tv" : "movie";
  const preview: SectionSpec = {
    id: "season-preview",
    rowId: seasonRowId(previewSeason.slug, mediaType, "popular"),
    label: seasonPreviewLabel(previewSeason, filter),
    optional: true,
    allowEmpty: true,
    href: filterHref({ path: "/browse", filter, season: previewSeason.slug }),
  };

  const [fixed, resolved] = await Promise.all([
    resolveSections(BROWSE_SECTIONS[filter], force),
    resolveSections([preview], force, { dropOptional: true }),
  ]);
  const previewSection = resolved[0];
  if (!previewSection || previewSection.titles.length === 0) return fixed;

  const fixedKeys = new Set(
    fixed.flatMap((section) => section.titles.map((title) => `${title.mediaType}:${title.tmdbId}`)),
  );
  const previewTitles = previewSection.titles.filter(
    (title) => !fixedKeys.has(`${title.mediaType}:${title.tmdbId}`),
  );
  if (previewTitles.length === 0) return fixed;

  return [...fixed, { ...previewSection, titles: previewTitles }];
}

/** A rail with fewer titles than this is "thin" and yields to fuller roommates. */
const THIN_RAIL = 3;

/** Resolves rails in parallel; opt-in cleanup drops optional empty/thin rails. */
async function resolveSections(
  specs: readonly SectionSpec[],
  force: boolean,
  { dropOptional = false }: { dropOptional?: boolean } = {},
): Promise<BrowseSection[]> {
  const resolved = await Promise.all(
    specs.map(async (section) => {
      const result = await getRow(section.rowId, {
        force,
        allowEmpty: section.allowEmpty ?? section.optional === true,
      });
      return {
        section,
        value: {
          id: section.id,
          label: section.label,
          titles: result.titles,
          state: result.state,
          ...(section.href ? { href: section.href } : {}),
        } satisfies BrowseSection,
      };
    }),
  );

  if (!dropOptional) return resolved.map(({ value }) => value);

  // Sibling cuts ask different questions, so the same title can appear in more
  // than one rail (a popular hit with a high rating, say). Remove repeats from
  // later rails in draw order so the page never shows the same poster twice.
  const seen = new Set<string>();
  const deduped = resolved.map(({ section, value }) => {
    const titles = value.titles.filter((title) => {
      const key = `${title.mediaType}:${title.tmdbId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return { section, value: { ...value, titles } };
  });

  // Optional rails carry a quality floor (a vote floor or a narrower cut), so
  // one can come back empty or with only a couple of titles. Drop empties
  // always; drop thin rails only when a fuller rail is on the same page, so a
  // genuinely small genre still shows what TMDB has.
  const nonEmpty = deduped
    .filter(({ section, value }) => !section.optional || value.titles.length > 0)
    .map(({ value }) => value);
  const hasFull = nonEmpty.some((value) => value.titles.length >= THIN_RAIL);
  if (!hasFull) return nonEmpty;

  const kept = deduped
    .filter(({ section, value }) => {
      if (!section.optional) return true;
      return value.titles.length >= THIN_RAIL;
    })
    .map(({ value }) => value);
  return kept.length > 0 ? kept : nonEmpty;
}

/**
 * The page-level story of a set of rails, for the copy that speaks once.
 *
 * Lifted out of the pages because it has to answer the same question in two
 * places — home's empty notice and browse's — and two implementations of "what
 * is a bare page" drift the moment one of them gains a state.
 *
 * There is no "stale" answer: a stale row is a row with titles in it, so a page
 * of stale rows is a page with rails, not a bare one.
 */
export type SectionsOutlook = "fresh" | "unconfigured" | "error";

export function sectionsOutlook(sections: BrowseSection[]): SectionsOutlook {
  if (sections.every((section) => section.state === "unconfigured")) return "unconfigured";
  if (sections.every((section) => section.state === "fresh")) return "fresh";
  return "error";
}

/**
 * Catalogue search.
 *
 * Empty query short-circuits before the credential read: nothing was asked, so
 * there is nothing to be unconfigured about. Results are **not** cached — the
 * query space is unbounded and a table keyed by it is one nobody tunes (lane 1
 * spec, D4). The per-title rows stay in `media_cache` because a detail visit
 * writes them, not because search does.
 */
export async function searchTitles({
  query,
  page = 1,
}: {
  query: string;
  page?: number;
}): Promise<SearchResult> {
  const trimmed = query.trim();
  if (!trimmed) {
    return { query: "", page: 1, totalPages: 0, titles: [], state: "idle" };
  }

  const credential = readTmdbCredential();
  if (!credential) {
    return { query: trimmed, page: 1, totalPages: 0, titles: [], state: "unconfigured" };
  }

  const safePage = Math.min(Math.max(1, Math.trunc(page)), MAX_SEARCH_PAGE);
  try {
    const result = await searchWithFallback(credential, trimmed, safePage);
    return {
      query: trimmed,
      page: result.page,
      totalPages: result.totalPages,
      titles: result.titles,
      state: "fresh",
    };
  } catch (error) {
    process.stderr.write(`[requester] TMDB search failed (${describeFailure(error)}).\n`);
    return { query: trimmed, page: safePage, totalPages: 0, titles: [], state: "error" };
  }
}

/**
 * A search that is allowed to be wrong about spelling, not about the film.
 *
 * One request when the words are good. When they are not, the relaxed variant
 * ("The Batman" → "Batman") gets one try — including on page 2+ when the
 * original query had no pages of its own — and a still-empty page 1 finally
 * asks the two typed catalogues directly, because `/search/multi` ranks people
 * and companies into the same list and can starve a real title out of the first
 * page. Paging a query that already had multiple pages never switches query.
 *
 * The worst case is four requests, and only for a query that found nothing.
 */
async function searchWithFallback(
  credential: TmdbCredential,
  query: string,
  page: number,
): Promise<{ titles: ShelfTitle[]; page: number; totalPages: number }> {
  const variants = searchVariants(query);
  const first = variants[0] ?? query;

  let result = await fetchSearch(credential, { query: first, page });
  if (result.titles.length > 0) return result;
  if (page > 1 && result.totalPages > 1) return result;

  for (const variant of variants.slice(1)) {
    result = await fetchSearch(credential, { query: variant, page });
    if (result.titles.length > 0) return result;
  }

  if (page > 1) return result;

  const relaxed = variants[variants.length - 1] ?? first;
  const [movies, series] = await Promise.all([
    fetchSearch(credential, { query: relaxed, page: 1, kind: "movie" }),
    fetchSearch(credential, { query: relaxed, page: 1, kind: "tv" }),
  ]);

  const seen = new Set<string>();
  const titles = [...movies.titles, ...series.titles].filter((title) => {
    const key = `${title.mediaType}:${title.tmdbId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // Nothing found anywhere: keep the honest empty answer from the first call.
  return titles.length > 0 ? { titles, page: 1, totalPages: 1 } : result;
}

/**
 * One cached title, card fields only, or null.
 *
 * Lane 2's list resolves a row's title and poster from here rather than reading
 * `media_cache` itself: the payload shape belongs to this seam, and a second
 * reader of that JSON would be a second place to break it.
 */
export function readCachedTitle(mediaType: MediaType, tmdbId: number): ShelfTitle | null {
  return readTitle(mediaType, tmdbId)?.title ?? null;
}

function hasDetailPayload(title: ShelfTitle): boolean {
  // Rail credits (`director`, `creators`, cast ids) are deliberately absent from
  // this test, for the same reason `externalIds` is: a payload cached before
  // they existed stays fresh, so no title refetches solely to gain them. The
  // rails appear on the next natural refresh. A rail that cannot be built is
  // dropped rather than drawn with an empty heading.
  return (
    title.genres !== undefined ||
    title.cast !== undefined ||
    title.runtimeMinutes !== undefined ||
    title.seasonCount !== undefined
  );
}

/**
 * One title, enriched.
 *
 * A cached card payload is not enough for a detail page, so freshness is
 * "cached **and** enriched". The merge keeps a list's card fields and a detail
 * response cannot delete one by omitting it. A 404 with nothing cached is the
 * only "not found" — a 404 with a payload shows the payload, because the user
 * has something to read either way.
 */
export async function getTitleDetail({
  mediaType,
  tmdbId,
}: {
  mediaType: MediaType;
  tmdbId: number;
}): Promise<DetailResult> {
  const cached = readTitle(mediaType, tmdbId);
  const fresh = cached !== null && hasDetailPayload(cached.title) && Date.now() - cached.fetchedAt.getTime() < SHELF_TTL_MS;

  if (fresh) return { title: cached.title, state: "fresh" };

  const credential = readTmdbCredential();
  if (!credential) {
    return cached ? { title: cached.title, state: "stale" } : { title: null, state: "unconfigured" };
  }

  try {
    const incoming = await fetchTitleDetail(credential, { mediaType, tmdbId });
    const merged = mergeTitlePayload(cached?.title ?? null, incoming, { tmdbId, mediaType });
    if (!merged.title) throw new Error("TMDB returned no usable title");

    writeTitle(merged, new Date());
    return { title: merged, state: "fresh" };
  } catch (error) {
    process.stderr.write(
      `[requester] TMDB title fetch failed (${mediaType}/${tmdbId}, ${describeFailure(error)}); ${
        cached ? "showing what we had" : "nothing to show"
      }.\n`,
    );

    if (cached) return { title: cached.title, state: "stale" };
    const notFound = error instanceof TmdbRequestError && error.status === 404;
    return { title: null, state: notFound ? "notfound" : "error" };
  }
}

/**
 * The three discovery rails a title page offers, built from the page's title.
 *
 * Every rail is an ordinary cached row, so one may be stale while its
 * neighbours are fresh, and a dead endpoint costs one rail instead of the page.
 * The current title is removed from each list: TMDB's similar and a person's
 * combined credits both include the title being looked at, and a rail that
 * recommends the page you are on is noise.
 *
 * A rail with nothing left after that filter is dropped rather than rendered
 * empty. The title page already has one subject; an empty heading beside it
 * would read as a broken feature, not as an honest "nothing here".
 */
export async function getTitleRails(title: ShelfTitle): Promise<TitleRail[]> {
  const specs: Array<{ id: TitleRail["id"]; label: string; rowId: RowId }> = [
    {
      id: "similar",
      label: "More like this",
      rowId: similarRowId(title.mediaType, title.tmdbId),
    },
  ];

  const lead = title.cast?.find(
    (member) => typeof member.id === "number" && Number.isInteger(member.id) && member.id > 0,
  );
  if (lead && typeof lead.id === "number") {
    specs.push({
      id: "filmography",
      label: `More with ${lead.name}`,
      rowId: personRowId(lead.id, "cast"),
    });
  }

  const director: PersonRef | null =
    title.mediaType === "movie" ? title.director ?? null : title.creators?.[0] ?? null;
  if (director) {
    specs.push({
      id: "creator",
      label: `More from ${director.name}`,
      rowId: personRowId(director.id, "crew"),
    });
  }

  const rails = await Promise.all(
    specs.map(async (spec) => {
      const result = await getRow(spec.rowId, { allowEmpty: true });
      return { id: spec.id, label: spec.label, titles: result.titles, state: result.state } satisfies TitleRail;
    }),
  );

  // The page you are on never recommends itself, and sibling rails deduplicate
  // in draw order so the same poster never repeats across "More like this",
  // "More with …" and "More from …".
  const seen = new Set<string>([`${title.mediaType}:${title.tmdbId}`]);
  const deduped: TitleRail[] = [];
  for (const rail of rails) {
    const titles = rail.titles.filter((candidate) => {
      const key = `${candidate.mediaType}:${candidate.tmdbId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (titles.length > 0) deduped.push({ ...rail, titles });
  }
  return deduped;
}

/**
 * One season's episodes.
 *
 * The caller proves the season number against the cached title before calling
 * this, so the only path into TMDB here is an id the app already lists. A
 * season row is replaced wholesale on success and left alone on failure: a
 * TMDB error must not be able to empty a list the person could still read.
 *
 * A 6-hour row serves a reload without a call, so opening a season twice costs
 * one upstream request, not two.
 */
/**
 * A synopsis can arrive after an episode airs.
 *
 * A season payload fetched *before* an episode's air date is allowed one
 * forced refetch once that episode has aired and has no synopsis. A payload
 * fetched after air is not: TMDB had its chance, and the 6-hour TTL covers
 * ordinary change.
 *
 * The refetch is bounded twice. A success writes `fetchedAt` past the air date,
 * so the predicate is false for good. A failure writes nothing, so the
 * predicate stays true — therefore the caller throttles attempts to one per
 * `SYNOPSIS_RECHECK_MS`; otherwise a permanently synopsis-less episode would
 * cost one upstream call on every visit, forever.
 */
export const SYNOPSIS_RECHECK_MS = 15 * 60 * 1000;
const MAX_SYNOPSIS_ATTEMPTS = 500;

const synopsisAttempts = new Map<string, number>();

function recordSynopsisAttempt(key: string, now: number): void {
  for (const [entryKey, timestamp] of synopsisAttempts) {
    if (now - timestamp >= SYNOPSIS_RECHECK_MS) synopsisAttempts.delete(entryKey);
  }
  synopsisAttempts.delete(key);
  while (synopsisAttempts.size >= MAX_SYNOPSIS_ATTEMPTS) {
    const oldest = synopsisAttempts.keys().next().value;
    if (oldest === undefined) break;
    synopsisAttempts.delete(oldest);
  }
  synopsisAttempts.set(key, now);
}

export function needsSynopsisRecheck(
  season: SeasonDetail,
  fetchedAt: Date,
  today: string,
): boolean {
  const fetchedDay = fetchedAt.toISOString().slice(0, 10);

  return season.episodes.some(
    (episode) =>
      !episode.overview &&
      episode.airDate !== null &&
      episode.airDate <= today &&
      fetchedDay < episode.airDate,
  );
}

/** Tests and a re-seed: forget the throttle, or one season's entry in it. */
export function clearSynopsisRechecks(key?: string): void {
  if (key) synopsisAttempts.delete(key);
  else synopsisAttempts.clear();
}

export async function getSeason({
  tmdbId,
  seasonNumber,
  now = Date.now(),
}: {
  tmdbId: number;
  seasonNumber: number;
  /** Injectable clock for tests; the pages never pass it. */
  now?: number;
}): Promise<SeasonResult> {
  const cached = readSeason(tmdbId, seasonNumber);
  const key = `${tmdbId}:${seasonNumber}`;
  const recheckDue =
    cached !== null && needsSynopsisRecheck(cached.season, cached.fetchedAt, todayIso(new Date(now)));
  const lastAttempt = synopsisAttempts.get(key) ?? 0;
  const recheck = recheckDue && now - lastAttempt >= SYNOPSIS_RECHECK_MS;
  if (recheck) recordSynopsisAttempt(key, now);

  const age = cached === null ? Number.POSITIVE_INFINITY : now - cached.fetchedAt.getTime();
  const fresh = cached !== null && age < SEASON_TTL_MS && !recheck;
  if (fresh) return { season: cached.season, state: "fresh" };

  const credential = readTmdbCredential();
  if (!credential) {
    return cached
      ? { season: cached.season, state: "stale" }
      : { season: null, state: "unconfigured" };
  }

  try {
    const season = await fetchSeason(credential, { tmdbId, seasonNumber });
    // Only a successful answer writes. An empty list is a success and is
    // written; a throw never reaches this line.
    writeSeason(tmdbId, season, new Date(now));
    return { season, state: "fresh" };
  } catch (error) {
    process.stderr.write(
      `[requester] TMDB season fetch failed (${tmdbId}/season/${seasonNumber}, ${describeFailure(error)}); ${
        cached ? "showing what we had" : "nothing to show"
      }.\n`,
    );

    if (cached) return { season: cached.season, state: "stale" };
    return { season: null, state: "error" };
  }
}