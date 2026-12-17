import {
  arrRequest,
  asArray,
  asRecord,
  clearQueue,
  isAlreadyAdded,
  numberField,
  type ArrDeps,
  type ArrFailure,
} from "./client";
import type { ArrDefaults } from "./defaults";
import { seriesAddBody } from "./payload";
import { progressFromQueue, type DownloadProgress } from "./progress";
import type { AddResult, LookupResult, ProbeResult, TitleSnapshot } from "./radarr";

/**
 * Sonarr, and the one thing it does differently.
 *
 * A series is identified by TVDB id in Sonarr's own model, and TMDB ids are what
 * this app holds. The brief assumed Sonarr could not look a series up by TMDB id
 * and that the app would need an external-ids call first. Measured on 3.0.10:
 * `term=tmdb:1399` answers with the right series, so no extra upstream is needed.
 *
 * It is not unambiguous, though. `tmdb:82856` returned The Mandalorian first and
 * an unrelated show second, so when the caller has a tvdbId it is used to pick the
 * item, and a lineup with no match is refused rather than guessed.
 */

function seriesDraft(entry: Record<string, unknown>): Record<string, unknown> | null {
  if (typeof entry.title !== "string" || !entry.title) return null;
  if (numberField(entry, "tvdbId") === null) return null;
  return entry;
}

async function findInLibrary(tvdbId: number, deps: ArrDeps): Promise<{ ok: boolean; arrId: number | null; failure?: ArrFailure }> {
  const reply = await arrRequest<unknown>("sonarr", `/series?tvdbId=${tvdbId}`, {}, deps);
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

async function lookupByTerm(
  term: string,
  deps: ArrDeps,
): Promise<{ ok: true; rows: Record<string, unknown>[] } | { ok: false; failure: ArrFailure }> {
  const reply = await arrRequest<unknown>("sonarr", `/series/lookup?term=${encodeURIComponent(term)}`, {}, deps);
  if (!reply.ok) return { ok: false, failure: reply.failure };
  const raw = asArray(reply.body);
  if (!raw) return { ok: false, failure: "rejected" };
  const rows = raw.flatMap((row) => {
    const record = asRecord(row);
    const draft = record ? seriesDraft(record) : null;
    return draft ? [draft] : [];
  });
  return { ok: true, rows };
}

export async function lookupSeries(
  { tmdbId, tvdbId }: { tmdbId: number; tvdbId?: number | null },
  deps: ArrDeps = {},
): Promise<LookupResult> {
  if (tvdbId) {
    const library = await findInLibrary(tvdbId, deps);
    if (!library.ok) return { ok: false, failure: library.failure ?? "unreachable" };
    if (library.arrId !== null) return { ok: true, lookup: { kind: "inLibrary", arrId: library.arrId } };

    // Prefer exact TVDB lookup when tvdbId is known; fall back to TMDB lookup if needed.
    const byTvdb = await lookupByTerm(`tvdb:${tvdbId}`, deps);
    if (!byTvdb.ok) return byTvdb;
    let chosen = byTvdb.rows.find((row) => numberField(row, "tvdbId") === tvdbId);

    if (!chosen) {
      const byTmdb = await lookupByTerm(`tmdb:${tmdbId}`, deps);
      if (!byTmdb.ok) return byTmdb;
      if (byTvdb.rows.length === 0 && byTmdb.rows.length === 0) {
        return { ok: true, lookup: { kind: "absent" } };
      }
      chosen = byTmdb.rows.find((row) => numberField(row, "tvdbId") === tvdbId);
    }

    if (!chosen) return { ok: false, failure: "notfound" };

    const id = numberField(chosen, "id");
    if (id !== null && id > 0) return { ok: true, lookup: { kind: "inLibrary", arrId: id } };
    return { ok: true, lookup: { kind: "new", draft: chosen } };
  }

  const byTmdb = await lookupByTerm(`tmdb:${tmdbId}`, deps);
  if (!byTmdb.ok) return byTmdb;
  if (byTmdb.rows.length === 0) return { ok: true, lookup: { kind: "absent" } };

  const chosen = byTmdb.rows[0]!;
  const id = numberField(chosen, "id");
  if (id !== null && id > 0) return { ok: true, lookup: { kind: "inLibrary", arrId: id } };

  const chosenTvdbId = numberField(chosen, "tvdbId");
  if (chosenTvdbId !== null) {
    const library = await findInLibrary(chosenTvdbId, deps);
    if (!library.ok) return { ok: false, failure: library.failure ?? "unreachable" };
    if (library.arrId !== null) return { ok: true, lookup: { kind: "inLibrary", arrId: library.arrId } };
  }

  return { ok: true, lookup: { kind: "new", draft: chosen } };
}

/**
 * The proactive probe: is the series already in Sonarr?
 *
 * With a TVDB id this is the same direct `/series?tvdbId=` query the adopt path
 * uses. Without one — an old cached payload with no `external_ids` — it falls
 * back to the TMDB lookup, which is still a single call and already handles the
 * Mandalorian ambiguity.
 */
export async function probeSeries(
  { tmdbId, tvdbId }: { tmdbId: number; tvdbId?: number | null },
  deps: ArrDeps = {},
): Promise<ProbeResult> {
  if (tvdbId) {
    const library = await findInLibrary(tvdbId, deps);
    return library.ok
      ? { ok: true, arrId: library.arrId }
      : { ok: false, failure: library.failure ?? "unreachable" };
  }

  const lookup = await lookupSeries({ tmdbId, tvdbId }, deps);
  if (!lookup.ok) return lookup;
  return lookup.lookup.kind === "inLibrary"
    ? { ok: true, arrId: lookup.lookup.arrId }
    : { ok: true, arrId: null };
}

/**
 * The POST body lives in `payload.ts`, so scripts/live-arr.mjs can import the
 * same function without opening a database. The add itself is here.
 */
export async function addSeries({
  tmdbId,
  tvdbId,
  draft,
  defaults,
  seasons = null,
  deps = {},
}: {
  tmdbId: number;
  tvdbId?: number | null;
  draft: Record<string, unknown>;
  defaults: ArrDefaults;
  seasons?: readonly number[] | null;
  deps?: ArrDeps;
}): Promise<AddResult> {
  let body: Record<string, unknown>;
  try {
    body = seriesAddBody(draft, defaults, seasons);
  } catch {
    return { ok: false, failure: "rejected" };
  }
  const reply = await arrRequest<unknown>("sonarr", "/series", { method: "POST", body }, deps);

  if (reply.ok) {
    const record = asRecord(reply.body);
    const arrId = record ? numberField(record, "id") : null;
    if (arrId === null) return { ok: false, failure: "rejected" };
    return { ok: true, arrId, already: false };
  }

  if (isAlreadyAdded(reply.body)) {
    const resolvedTvdbId = numberField(draft, "tvdbId") ?? tvdbId ?? null;
    const library = resolvedTvdbId === null ? null : await findInLibrary(resolvedTvdbId, deps);
    if (library?.ok && library.arrId !== null) return { ok: true, arrId: library.arrId, already: true };
  }

  // A series that is already there and cannot be re-found is still not a failure
  // the person can act on; the lookup below will find it on the next refresh.
  void tmdbId;
  return { ok: false, failure: reply.failure };
}

function statisticsHasFiles(statistics: Record<string, unknown> | null): boolean {
  if (!statistics) return false;
  const episodesWithFiles = numberField(statistics, "episodeFileCount") ?? 0;
  // Prefer `episodeCount` (aired monitored episodes) so continuing shows and
  // single-season requests become ready once every aired episode has a file.
  const expectedEpisodes =
    numberField(statistics, "episodeCount") ?? numberField(statistics, "totalEpisodeCount") ?? 0;
  return expectedEpisodes > 0 && episodesWithFiles >= expectedEpisodes;
}

/**
 * Whether a Sonarr series record has files for all aired monitored episodes
 * (or strictly for the requested `seasonScope` when present).
 */
export function seriesHasFiles(
  record: Record<string, unknown>,
  seasonScope?: readonly number[] | null,
): boolean {
  if (seasonScope && seasonScope.length > 0) {
    const seasons = asArray(record.seasons);
    if (seasons) {
      const byNumber = new Map<number, Record<string, unknown>>();
      for (const entry of seasons) {
        const season = asRecord(entry);
        const num = season ? numberField(season, "seasonNumber") : null;
        if (season && num !== null) byNumber.set(num, season);
      }

      for (const wanted of seasonScope) {
        const season = byNumber.get(wanted);
        if (!season) return false;
        if (!statisticsHasFiles(asRecord(season.statistics))) return false;
      }
      return true;
    }
  }

  return statisticsHasFiles(asRecord(record.statistics));
}

/**
 * A series is "ready" when every aired monitored episode (or requested season) has a file.
 *
 * `statistics` is null on some reads (measured: present on the POST response,
 * null on a `?tvdbId=` list read), so a missing block is "no files yet", never a
 * crash and never "ready".
 */
export async function readSeries(
  arrId: number,
  deps: ArrDeps = {},
  seasonScope?: readonly number[] | null,
): Promise<{ ok: true; snapshot: TitleSnapshot } | { ok: false; failure: ArrFailure }> {
  const reply = await arrRequest<unknown>("sonarr", `/series/${arrId}`, {}, deps);
  if (!reply.ok) return { ok: false, failure: reply.failure };
  const record = asRecord(reply.body);
  if (!record) return { ok: false, failure: "rejected" };

  return { ok: true, snapshot: { inLibrary: true, hasFile: seriesHasFiles(record, seasonScope) } };
}

/** Take this series back out of Sonarr. Files are left alone, as with films. */
export async function deleteSeries(arrId: number, deps: ArrDeps = {}): Promise<{ ok: true } | { ok: false; failure: ArrFailure }> {
  await clearQueue("sonarr", "seriesId", arrId, deps);

  const reply = await arrRequest<unknown>("sonarr", `/series/${arrId}`, { method: "DELETE" }, deps);
  if (!reply.ok && reply.failure === "notfound") return { ok: true };
  return reply.ok ? { ok: true } : { ok: false, failure: reply.failure };
}

export async function seriesQueued(
  arrId: number,
  deps: ArrDeps = {},
): Promise<{ ok: true; queued: boolean; progress: DownloadProgress | null } | { ok: false; failure: ArrFailure }> {
  const reply = await arrRequest<unknown>(
    "sonarr",
    `/queue?page=1&pageSize=10&includeSeries=true&seriesIds=${arrId}`,
    {},
    deps,
  );
  if (!reply.ok) return { ok: false, failure: reply.failure };
  const record = asRecord(reply.body);
  const records = record ? asArray(record.records) ?? [] : [];
  const queued = records.some((entry) => {
    const row = asRecord(entry);
    return row !== null && numberField(row, "seriesId") === arrId;
  });
  return { ok: true, queued, progress: progressFromQueue(reply.body, "seriesId", arrId) };
}