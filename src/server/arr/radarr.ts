import {
  arrRequest,
  asArray,
  asRecord,
  booleanField,
  clearQueue,
  isAlreadyAdded,
  numberField,
  type ArrDeps,
  type ArrFailure,
} from "./client";
import type { ArrDefaults } from "./defaults";
import { movieAddBody } from "./payload";
import { progressFromQueue, type DownloadProgress } from "./progress";

/**
 * Radarr, in four questions and one answer.
 *
 * The order is deliberate and it is what makes a double tap harmless: ask
 * whether the library already has it (`/movie?tmdbId=` is a direct query and
 * answered `[]` for a title that was not there), then look it up to build a
 * draft, then post, then read back. Radarr rejects the second POST with
 * `MovieExistsValidator` and adds nothing — measured — so the only job left is
 * to recognise that 400 as "already there" rather than as a failure.
 */

export type TitleLookup =
  | { kind: "absent" }
  | { kind: "inLibrary"; arrId: number }
  | { kind: "new"; draft: Record<string, unknown> };

export type LookupResult =
  | { ok: true; lookup: TitleLookup }
  | { ok: false; failure: ArrFailure };

export type AddResult =
  | { ok: true; arrId: number; already: boolean }
  | { ok: false; failure: ArrFailure };

export type TitleSnapshot = { inLibrary: boolean; hasFile: boolean };

/** Does arr already have this title? The probe's one question, with no add. */
export type ProbeResult = { ok: true; arrId: number | null } | { ok: false; failure: ArrFailure };

function movieDraft(entry: Record<string, unknown>, tmdbId: number): Record<string, unknown> | null {
  if (numberField(entry, "tmdbId") !== tmdbId) return null;
  if (typeof entry.title !== "string" || !entry.title) return null;
  return entry;
}

async function findInLibrary(tmdbId: number, deps: ArrDeps): Promise<{ ok: boolean; arrId: number | null; failure?: ArrFailure }> {
  const reply = await arrRequest<unknown>("radarr", `/movie?tmdbId=${tmdbId}`, {}, deps);
  if (!reply.ok) return { ok: false, arrId: null, failure: reply.failure };
  const rows = asArray(reply.body);
  if (!rows) return { ok: false, arrId: null, failure: "rejected" };
  for (const row of rows) {
    const record = asRecord(row);
    const id = record ? numberField(record, "id") : null;
    if (id !== null && id > 0) return { ok: true, arrId: id };
  }
  return { ok: true, arrId: null };
}

export async function lookupMovie({ tmdbId }: { tmdbId: number }, deps: ArrDeps = {}): Promise<LookupResult> {
  const library = await findInLibrary(tmdbId, deps);
  if (!library.ok) return { ok: false, failure: library.failure ?? "unreachable" };
  if (library.arrId !== null) return { ok: true, lookup: { kind: "inLibrary", arrId: library.arrId } };

  const term = `tmdb:${tmdbId}`;
  const reply = await arrRequest<unknown>("radarr", `/movie/lookup?term=${encodeURIComponent(term)}`, {}, deps);
  if (!reply.ok) return { ok: false, failure: reply.failure };

  const rows = asArray(reply.body) ?? [];
  for (const row of rows) {
    const record = asRecord(row);
    const draft = record ? movieDraft(record, tmdbId) : null;
    if (draft) return { ok: true, lookup: { kind: "new", draft } };
  }

  // An empty lookup is a title Radarr does not know. That is a sentence, not a throw.
  return { ok: true, lookup: { kind: "absent" } };
}

/**
 * The proactive probe: is the film already in Radarr?
 *
 * `/movie?tmdbId=` is the direct query and answers `[]` for a title that is
 * not there, so this is one call and no draft. It deliberately does not look
 * the title up: a probe that Radarr cannot answer should cost one request, not
 * two, and "not in the library" is the only other answer the chip needs.
 */
export async function probeMovie(tmdbId: number, deps: ArrDeps = {}): Promise<ProbeResult> {
  const library = await findInLibrary(tmdbId, deps);
  return library.ok
    ? { ok: true, arrId: library.arrId }
    : { ok: false, failure: library.failure ?? "unreachable" };
}

export async function addMovie({
  tmdbId,
  draft,
  defaults,
  deps = {},
}: {
  tmdbId: number;
  draft: Record<string, unknown>;
  defaults: ArrDefaults;
  deps?: ArrDeps;
}): Promise<AddResult> {
  const reply = await arrRequest<unknown>("radarr", "/movie", { method: "POST", body: movieAddBody(draft, defaults) }, deps);

  if (reply.ok) {
    const record = asRecord(reply.body);
    const arrId = record ? numberField(record, "id") : null;
    if (arrId === null) return { ok: false, failure: "rejected" };
    return { ok: true, arrId, already: false };
  }

  // The measured duplicate: 400 MovieExistsValidator, nothing changed. Adopt the
  // id the library already has instead of reporting a failure the person cannot act on.
  if (isAlreadyAdded(reply.body)) {
    const library = await findInLibrary(tmdbId, deps);
    if (library.ok && library.arrId !== null) return { ok: true, arrId: library.arrId, already: true };
  }

  return { ok: false, failure: reply.failure };
}

export async function readMovie(arrId: number, deps: ArrDeps = {}): Promise<
  { ok: true; snapshot: TitleSnapshot } | { ok: false; failure: ArrFailure }
> {
  const reply = await arrRequest<unknown>("radarr", `/movie/${arrId}`, {}, deps);
  if (!reply.ok) return { ok: false, failure: reply.failure };
  const record = asRecord(reply.body);
  if (!record) return { ok: false, failure: "rejected" };
  return { ok: true, snapshot: { inLibrary: true, hasFile: booleanField(record, "hasFile") } };
}

/**
 * Take this film back out of Radarr.
 *
 * No `deleteFiles=true`: removing the record is a decision about what to fetch,
 * and deleting bytes is a different, irreversible one. A partial download is
 * arr's to clean up; a finished file stays until somebody says otherwise.
 */
export async function deleteMovie(arrId: number, deps: ArrDeps = {}): Promise<{ ok: true } | { ok: false; failure: ArrFailure }> {
  // Removing the record does not stop a download that is already running: arr
  // forgets the film and the client keeps chewing. The queue item has to be
  // removed *from the client* first, or "cancel" is a lie that costs bandwidth.
  await clearQueue("radarr", "movieId", arrId, deps);

  const reply = await arrRequest<unknown>("radarr", `/movie/${arrId}`, { method: "DELETE" }, deps);
  // Already gone is the outcome the caller wanted.
  if (!reply.ok && reply.failure === "notfound") return { ok: true };
  return reply.ok ? { ok: true } : { ok: false, failure: reply.failure };
}

/** One queue row for this movie? Progress lives here and nowhere else. */
export async function movieQueued(arrId: number, deps: ArrDeps = {}): Promise<{ ok: true; queued: boolean; progress: DownloadProgress | null } | { ok: false; failure: ArrFailure }> {
  const reply = await arrRequest<unknown>(
    "radarr",
    `/queue?page=1&pageSize=10&includeMovie=true&movieIds=${arrId}`,
    {},
    deps,
  );
  if (!reply.ok) return { ok: false, failure: reply.failure };
  const record = asRecord(reply.body);
  const records = record ? asArray(record.records) ?? [] : [];
  const queued = records.some((entry) => {
    const row = asRecord(entry);
    return row !== null && numberField(row, "movieId") === arrId;
  });
  return { ok: true, queued, progress: progressFromQueue(reply.body, "movieId", arrId) };
}