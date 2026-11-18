import {
  arrRequest,
  asArray,
  asRecord,
  booleanField,
  isAlreadyAdded,
  numberField,
  type ArrDeps,
  type ArrFailure,
} from "./client";
import type { ArrDefaults } from "./defaults";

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

function movieDraft(entry: Record<string, unknown>, tmdbId: number): Record<string, unknown> | null {
  if (numberField(entry, "tmdbId") !== tmdbId) return null;
  if (typeof entry.title !== "string" || !entry.title) return null;
  return entry;
}

async function findInLibrary(tmdbId: number, deps: ArrDeps): Promise<{ ok: boolean; arrId: number | null; failure?: ArrFailure }> {
  const reply = await arrRequest<unknown>("radarr", `/movie?tmdbId=${tmdbId}`, {}, deps);
  if (!reply.ok) return { ok: false, arrId: null, failure: reply.failure };
  const rows = asArray(reply.body) ?? [];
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
 * The POST body.
 *
 * `monitor: "movieOnly"` and `searchForMovie: true` are the two fields that make
 * a request a request: without the search, the row exists in Radarr and nothing
 * is looking for a file. `minimumAvailability` is the only value the probe
 * exercised on 5.3.6.
 */
export function movieAddBody(
  draft: Record<string, unknown>,
  defaults: ArrDefaults,
): Record<string, unknown> {
  return {
    ...draft,
    qualityProfileId: defaults.qualityProfileId,
    rootFolderPath: defaults.rootFolder,
    monitored: true,
    minimumAvailability: "released",
    addOptions: { searchForMovie: true, monitor: "movieOnly" },
  };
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

/** One queue row for this movie? Progress lives here and nowhere else. */
export async function movieQueued(arrId: number, deps: ArrDeps = {}): Promise<{ ok: true; queued: boolean } | { ok: false; failure: ArrFailure }> {
  const reply = await arrRequest<unknown>(
    "radarr",
    `/queue?page=1&pageSize=10&includeMovie=true&movieIds=${arrId}`,
    {},
    deps,
  );
  if (!reply.ok) return { ok: false, failure: reply.failure };
  const record = asRecord(reply.body);
  const total = record ? numberField(record, "totalRecords") : null;
  return { ok: true, queued: (total ?? 0) > 0 };
}