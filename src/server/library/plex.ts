import type { LibraryEpisode, LibraryTitle } from "./types";
import { readMediaServer, readMediaServerSecret } from "./store";
import type { LibraryDeps, LibraryFailure } from "./types";

/**
 * The one place that opens a socket to Plex.
 *
 * The house rules are the arr client's: the origin comes from the stored row,
 * paths are fixed strings, the token travels in `X-Plex-Token` and nowhere
 * else, redirects are errors, every request has a deadline, and a failure is an
 * enum. Plex answers XML by default, so the client asks for JSON and treats an
 * unreadable body as `rejected` rather than guessing.
 *
 * `includeGuids=1` is the whole reason a title can be matched by TMDB id. The
 * top-level `guid` is Plex's own agent id and is not a TMDB id; only the
 * `Guid[]` entries are.
 */

const TIMEOUT_MS = 5_000;
const PAGE_SIZE = 500;
const MAX_PAGES_PER_SECTION = 200;

export type PlexSection = {
  key: string;
  type: "movie" | "show";
  title: string;
};

export type PlexTitle = LibraryTitle;

export type PlexReply<T> =
  | { ok: true; status: number; body: T }
  | { ok: false; failure: LibraryFailure; status?: number };

export type PlexLocation = { baseUrl: string; secret: string };

function storedLocation(): PlexLocation | null {
  const row = readMediaServer("plex");
  if (!row || !row.readable) return null;
  const secret = readMediaServerSecret("plex");
  if (!secret) return null;
  return { baseUrl: row.baseUrl, secret };
}

function failureForStatus(status: number): LibraryFailure {
  if (status === 401 || status === 403) return "refused";
  if (status === 404) return "notfound";
  return "rejected";
}

function asArray(value: unknown): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") return [value];
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value ? value : null;
}

function numberField(record: Record<string, unknown>, key: string): number | null {
  const value = record[key];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function plexRequest<T>(
  location: PlexLocation,
  path: string,
  deps: LibraryDeps = {},
): Promise<PlexReply<T>> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(`${location.baseUrl}${path}`, {
      headers: {
        "X-Plex-Token": location.secret,
        accept: "application/json",
      },
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return { ok: false, failure: "unreachable" };
  }

  const body = await readJson(response);
  if (response.ok) return { ok: true, status: response.status, body: body as T };
  return { ok: false, failure: failureForStatus(response.status), status: response.status };
}

function mediaContainer(body: unknown): Record<string, unknown> | null {
  const record = asRecord(body);
  return record ? asRecord(record.MediaContainer) : null;
}

function containerRows(body: unknown, field: "Directory" | "Metadata"): unknown[] {
  const container = mediaContainer(body);
  return (container ? asArray(container[field]) : null) ?? [];
}

/** Every movie/show library, in Plex's own order. Other library types are skipped. */
function parseSections(body: unknown): PlexSection[] {
  const sections: PlexSection[] = [];

  for (const row of containerRows(body, "Directory")) {
    const record = asRecord(row);
    if (!record) continue;
    const type = record.type;
    const key = stringField(record, "key") ?? numberField(record, "key")?.toString() ?? null;
    if (!key) continue;
    if (type !== "movie" && type !== "show") continue;
    sections.push({
      key,
      type,
      title: stringField(record, "title") ?? (type === "movie" ? "Movies" : "TV Shows"),
    });
  }

  return sections;
}

export async function listPlexSections(
  deps: LibraryDeps = {},
): Promise<{ ok: true; sections: PlexSection[] } | { ok: false; failure: LibraryFailure }> {
  const location = storedLocation();
  if (!location) return { ok: false, failure: "unconfigured" };

  const reply = await plexRequest<unknown>(location, "/library/sections", deps);
  if (!reply.ok) return { ok: false, failure: reply.failure };
  return { ok: true, sections: parseSections(reply.body) };
}

/**
 * A read-only check for the admin form.
 *
 * `secret` blank means "use the stored token", so the Test button can vouch for
 * a saved row without asking the browser to hold the token again. The typed
 * address is normalised by the caller.
 */
export async function testPlex(
  input: { baseUrl: string; secret?: string },
  deps: LibraryDeps = {},
): Promise<{ ok: true; sections: number; attempted: boolean } | { ok: false; failure: LibraryFailure; attempted: boolean }> {
  const secret = input.secret?.trim() || readMediaServerSecret("plex");
  if (!secret) return { ok: false, failure: "unconfigured", attempted: false };

  const reply = await plexRequest<unknown>({ baseUrl: input.baseUrl, secret }, "/library/sections", deps);
  if (!reply.ok) return { ok: false, failure: reply.failure, attempted: true };
  return { ok: true, sections: parseSections(reply.body).length, attempted: true };
}

/**
 * Parse one page. A title with no `tmdb://` GUID is skipped, never guessed from
 * its name: a false "you already have it" is worse than a duplicate request.
 */
export function parsePlexPage(body: unknown): PlexTitle[] {
  return containerRows(body, "Metadata").flatMap((row) => {
    const title = parsePlexRow(row);
    return title ? [title] : [];
  });
}

/** One `Metadata` row as a title, or null when it is not one this app can key. */
export function parsePlexRow(row: unknown): PlexTitle | null {
  const record = asRecord(row);
  if (!record) return null;

  const type = record.type;
  const mediaType = type === "movie" ? "movie" : type === "show" ? "tv" : null;
  if (!mediaType) return null;

  const sourceItemId =
    stringField(record, "ratingKey") ?? numberField(record, "ratingKey")?.toString() ?? null;
  const title = stringField(record, "title");
  if (!sourceItemId || !title) return null;

  const guids = asArray(record.Guid) ?? [];
  let tmdbId: number | null = null;
  for (const entry of guids) {
    const guid = asRecord(entry);
    const id = guid ? stringField(guid, "id") : null;
    if (!id || !id.startsWith("tmdb://")) continue;
    const parsed = Number(id.slice("tmdb://".length));
    if (Number.isInteger(parsed) && parsed > 0) {
      tmdbId = parsed;
      break;
    }
  }
  if (tmdbId === null) return null;

  const episodeCount = mediaType === "tv" ? numberField(record, "leafCount") : null;
  // A show with a known zero episode count is an empty shell, not a title
  // someone can watch. A missing count is Plex omitting the field, not zero.
  if (mediaType === "tv" && episodeCount !== null && episodeCount <= 0) return null;

  return {
    sourceItemId,
    mediaType,
    tmdbId,
    title,
    year: numberField(record, "year"),
    episodeCount,
  };
}

/**
 * One episode page, resolved against the show's own TMDB identity.
 *
 * Plex numbers episodes with `parentIndex` (season) and `index` (episode), and
 * names the series by `grandparentRatingKey`. Rows for a show the title sweep
 * skipped — no TMDB GUID, or an empty shell — have no identity to key on, so
 * they are dropped rather than guessed at. A row missing either index is not a
 * season episode and is skipped too.
 */
export function parseEpisodePage(
  body: unknown,
  showsByKey: Map<string, number>,
): LibraryEpisode[] {
  return containerRows(body, "Metadata").flatMap((row) => {
    const episode = parseEpisodeRow(row, showsByKey);
    return episode ? [episode] : [];
  });
}

/** One `Metadata` row as an episode, or null when it has no show/index. */
export function parseEpisodeRow(
  row: unknown,
  showsByKey: Map<string, number>,
): LibraryEpisode | null {
  const record = asRecord(row);
  if (!record) return null;

  const parent =
    stringField(record, "grandparentRatingKey") ??
    numberField(record, "grandparentRatingKey")?.toString() ??
    null;
  if (!parent) return null;
  const showTmdbId = showsByKey.get(parent);
  if (showTmdbId === undefined) return null;

  const sourceItemId =
    stringField(record, "ratingKey") ?? numberField(record, "ratingKey")?.toString() ?? null;
  const seasonNumber = numberField(record, "parentIndex");
  const episodeNumber = numberField(record, "index");
  if (!sourceItemId || seasonNumber === null || episodeNumber === null) return null;
  if (!Number.isInteger(seasonNumber) || seasonNumber < 0) return null;
  if (!Number.isInteger(episodeNumber) || episodeNumber < 0) return null;

  return { showTmdbId, sourceItemId, seasonNumber, episodeNumber };
}

function totalSize(body: unknown): number | null {
  const container = mediaContainer(body);
  return container ? numberField(container, "totalSize") : null;
}

/** Plex section types: 1 movies, 2 shows, 4 episodes. */
type SectionType = 1 | 2 | 4;

async function readSectionPage({
  location,
  section,
  type,
  start,
  deps,
}: {
  location: PlexLocation;
  section: PlexSection;
  type: SectionType;
  start: number;
  deps: LibraryDeps;
}): Promise<PlexReply<unknown>> {
  const path =
    `/library/sections/${encodeURIComponent(section.key)}/all` +
    `?includeGuids=1&type=${type}` +
    `&X-Plex-Container-Start=${start}&X-Plex-Container-Size=${PAGE_SIZE}`;
  return plexRequest<unknown>(location, path, deps);
}

/**
 * Every row of one section type.
 *
 * Rows are accumulated rather than streamed: a page is already a parsed JSON
 * document, and the caller needs the whole set to deduplicate. Pagination
 * counts rows, not headers, because Plex reports `totalSize` in the body.
 *
 * Hitting the page cap is a failure, not a short answer. A truncated sweep
 * would be stored as a complete snapshot, and the stale-row delete would then
 * remove episodes the sweep never reached — the season page would call them
 * Missing. Refusing the run keeps the previous snapshot and records the cause.
 */
async function readEveryRow({
  location,
  section,
  type,
  deps,
}: {
  location: PlexLocation;
  section: PlexSection;
  type: SectionType;
  deps: LibraryDeps;
}): Promise<{ ok: true; rows: unknown[] } | { ok: false; failure: LibraryFailure }> {
  const rows: unknown[] = [];
  let start = 0;

  for (let page = 0; page < MAX_PAGES_PER_SECTION; page += 1) {
    const reply = await readSectionPage({ location, section, type, start, deps });
    if (!reply.ok) return { ok: false, failure: reply.failure };

    const pageRows = containerRows(reply.body, "Metadata");
    rows.push(...pageRows);

    const total = totalSize(reply.body);
    // Stop on an empty page, on a short page when Plex gave no total, or when
    // the declared total has been reached. Rows with no TMDB GUID still count
    // toward the page, so a skipped title cannot end pagination early.
    if (pageRows.length === 0) return { ok: true, rows };
    if (total !== null && start + pageRows.length >= total) return { ok: true, rows };
    if (total === null && pageRows.length < PAGE_SIZE) return { ok: true, rows };
    start += pageRows.length;
  }

  return { ok: false, failure: "rejected" };
}

/**
 * The full library: titles deduplicated by `(mediaType, tmdbId)`, plus every
 * episode of every show that has a TMDB identity.
 *
 * Shows are swept first so the episode sweep can resolve `grandparentRatingKey`
 * to a TMDB id. That map is also the filter: an episode of a show Plex could
 * not match to TMDB has nowhere to belong, and a guessed match would tag the
 * wrong series.
 */
export async function fetchPlexLibrary(deps: LibraryDeps = {}): Promise<
  | { ok: true; sections: number; titles: PlexTitle[]; episodes: LibraryEpisode[] }
  | { ok: false; failure: LibraryFailure }
> {
  const location = storedLocation();
  if (!location) return { ok: false, failure: "unconfigured" };

  const sectionsReply = await plexRequest<unknown>(location, "/library/sections", deps);
  if (!sectionsReply.ok) return { ok: false, failure: sectionsReply.failure };
  const sections = parseSections(sectionsReply.body);

  const byKey = new Map<string, PlexTitle>();
  for (const section of sections.filter((entry) => entry.type === "movie")) {
    const page = await readEveryRow({ location, section, type: 1, deps });
    if (!page.ok) return { ok: false, failure: page.failure };
    for (const title of page.rows.flatMap((row) => parsePlexRow(row) ?? [])) {
      const key = `${title.mediaType}:${title.tmdbId}`;
      if (!byKey.has(key)) byKey.set(key, title);
    }
  }

  const showsByKey = new Map<string, number>();
  for (const section of sections.filter((entry) => entry.type === "show")) {
    const page = await readEveryRow({ location, section, type: 2, deps });
    if (!page.ok) return { ok: false, failure: page.failure };
    for (const title of page.rows.flatMap((row) => parsePlexRow(row) ?? [])) {
      const key = `${title.mediaType}:${title.tmdbId}`;
      if (!byKey.has(key)) byKey.set(key, title);
      showsByKey.set(title.sourceItemId, title.tmdbId);
    }
  }

  const episodesByKey = new Map<string, LibraryEpisode>();
  for (const section of sections.filter((entry) => entry.type === "show")) {
    const page = await readEveryRow({ location, section, type: 4, deps });
    if (!page.ok) return { ok: false, failure: page.failure };
    for (const episode of page.rows.flatMap((row) => parseEpisodeRow(row, showsByKey) ?? [])) {
      episodesByKey.set(
        `${episode.showTmdbId}:${episode.seasonNumber}:${episode.episodeNumber}`,
        episode,
      );
    }
  }

  return {
    ok: true,
    sections: sections.length,
    titles: [...byKey.values()],
    episodes: [...episodesByKey.values()],
  };
}