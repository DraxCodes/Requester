import type { LibraryTitle } from "./types";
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
  const titles: PlexTitle[] = [];

  for (const row of containerRows(body, "Metadata")) {
    const record = asRecord(row);
    if (!record) continue;

    const type = record.type;
    const mediaType = type === "movie" ? "movie" : type === "show" ? "tv" : null;
    if (!mediaType) continue;

    const sourceItemId =
      stringField(record, "ratingKey") ?? numberField(record, "ratingKey")?.toString() ?? null;
    const title = stringField(record, "title");
    if (!sourceItemId || !title) continue;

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
    if (tmdbId === null) continue;

    const episodeCount = mediaType === "tv" ? numberField(record, "leafCount") : null;
    // A show with a known zero episode count is an empty shell, not a title
    // someone can watch. A missing count is Plex omitting the field, not zero.
    if (mediaType === "tv" && episodeCount !== null && episodeCount <= 0) continue;

    titles.push({
      sourceItemId,
      mediaType,
      tmdbId,
      title,
      year: numberField(record, "year"),
      episodeCount,
    });
  }

  return titles;
}

/** How many rows the page carried, including rows with no TMDB GUID. */
function pageRowCount(body: unknown): number {
  return containerRows(body, "Metadata").length;
}

function totalSize(body: unknown): number | null {
  const container = mediaContainer(body);
  return container ? numberField(container, "totalSize") : null;
}

async function readSectionPage({
  location,
  section,
  start,
  deps,
}: {
  location: PlexLocation;
  section: PlexSection;
  start: number;
  deps: LibraryDeps;
}): Promise<PlexReply<unknown>> {
  const type = section.type === "movie" ? 1 : 2;
  const path =
    `/library/sections/${encodeURIComponent(section.key)}/all` +
    `?includeGuids=1&type=${type}` +
    `&X-Plex-Container-Start=${start}&X-Plex-Container-Size=${PAGE_SIZE}`;
  return plexRequest<unknown>(location, path, deps);
}

/**
 * The full movie/show inventory, deduplicated by `(mediaType, tmdbId)`.
 *
 * `sourceItemId` is the first Plex item seen for a title. A 4K and an HD copy
 * are one owned title; the future episode lane will use the show's own
 * ratingKey, which is the same for both versions of a show.
 */
export async function fetchPlexTitles(
  deps: LibraryDeps = {},
): Promise<
  | { ok: true; sections: number; titles: PlexTitle[] }
  | { ok: false; failure: LibraryFailure }
> {
  const location = storedLocation();
  if (!location) return { ok: false, failure: "unconfigured" };

  const sectionsReply = await plexRequest<unknown>(location, "/library/sections", deps);
  if (!sectionsReply.ok) return { ok: false, failure: sectionsReply.failure };
  const sections = parseSections(sectionsReply.body);

  const byKey = new Map<string, PlexTitle>();
  for (const section of sections) {
    let start = 0;
    for (let page = 0; page < MAX_PAGES_PER_SECTION; page += 1) {
      const reply = await readSectionPage({ location, section, start, deps });
      if (!reply.ok) return { ok: false, failure: reply.failure };

      for (const title of parsePlexPage(reply.body)) {
        const key = `${title.mediaType}:${title.tmdbId}`;
        if (!byKey.has(key)) byKey.set(key, title);
      }

      const rows = pageRowCount(reply.body);
      const total = totalSize(reply.body);
      // Stop on an empty page, on a short page when Plex gave no total, or when
      // the declared total has been reached. Rows without a TMDB GUID still
      // count toward the page, so a skipped title cannot end pagination early.
      if (rows === 0) break;
      if (total !== null && start + rows >= total) break;
      if (total === null && rows < PAGE_SIZE) break;
      start += rows;
    }
  }

  return { ok: true, sections: sections.length, titles: [...byKey.values()] };
}