import type { MediaType } from "@/server/metadata";
import type { RequestStatus } from "@/lib/request-copy";
import { integrationFor } from "@/lib/request-copy";
import type { ArrDeps, ArrFailure } from "./client";
import type { ArrDefaults } from "./defaults";
import { resolveDefaults, listChoices, saveStoredDefaults, storedDefaults } from "./defaults";
import { addMovie, deleteMovie, lookupMovie, movieQueued, probeMovie, readMovie, type AddResult, type LookupResult, type ProbeResult } from "./radarr";
import { addSeries, deleteSeries, lookupSeries, probeSeries, readSeries, seriesHasFiles, seriesQueued } from "./sonarr";
import { deriveStatus, STATUS_TTL_MS } from "./status";
import type { DownloadProgress } from "./progress";
import { readArrSnapshot, type ArrSnapshot } from "./snapshot";
import { readDiskspace } from "./diskspace";

/**
 * The arr seam: the rest of the app learns four verbs and never which app is
 * being asked, what a lookup term looks like, or what "already added" is called.
 */

export type { ArrDeps, ArrFailure } from "./client";
export type { ArrDefaults, ArrChoices } from "./defaults";
export type { AddResult, LookupResult, ProbeResult, TitleSnapshot } from "./radarr";
export type { DownloadProgress } from "./progress";
export type { ArrSnapshot } from "./snapshot";
export { readArrSnapshot };
export { diskspaceLine, formatBytes } from "./diskspace";
export type { Diskspace } from "./diskspace";
export { readDiskspace };
export { STATUS_TTL_MS, deriveStatus } from "./status";
export { setupBlock } from "./configured";
export { listChoices, resetLanguageProfileCache, resolveDefaults, saveStoredDefaults, storedDefaults } from "./defaults";
export { seriesHasFiles };
export {
  ARR_PRESENCE_TTL_MS,
  arrPresenceForTitles,
  ensureArrPresenceFresh,
  parseArrPresence,
  syncArrPresence,
} from "./presence";

export function lookupTitle(
  { mediaType, tmdbId, tvdbId }: { mediaType: MediaType; tmdbId: number; tvdbId?: number | null },
  deps: ArrDeps = {},
): Promise<LookupResult> {
  return mediaType === "tv" ? lookupSeries({ tmdbId, tvdbId }, deps) : lookupMovie({ tmdbId }, deps);
}

export function addTitle(
  {
    mediaType,
    tmdbId,
    tvdbId,
    draft,
    defaults,
    seasons = null,
  }: {
    mediaType: MediaType;
    tmdbId: number;
    tvdbId?: number | null;
    draft: Record<string, unknown>;
    defaults: ArrDefaults;
    /** Seasons to monitor; null means the whole series. */
    seasons?: readonly number[] | null;
  },
  deps: ArrDeps = {},
): Promise<AddResult> {
  return mediaType === "tv"
    ? addSeries({ tmdbId, tvdbId, draft, defaults, seasons, deps })
    : addMovie({ tmdbId, draft, defaults, deps });
}

/**
 * The probe's one question: does arr already have this title, and what is its
 * id? No add, no draft, no queue read — the caller decides what the answer
 * means.
 */
export function probeTitle(
  { mediaType, tmdbId, tvdbId }: { mediaType: MediaType; tmdbId: number; tvdbId?: number | null },
  deps: ArrDeps = {},
): Promise<ProbeResult> {
  return mediaType === "tv" ? probeSeries({ tmdbId, tvdbId }, deps) : probeMovie(tmdbId, deps);
}

/**
 * Read the title and the queue together, then say one word.
 *
 * Two reads because they are two facts — a title can have a file *and* sit in a
 * queue behind an upgrade — and because only the queue can honestly say
 * "downloading". A failed read is a failure; a failed queue read is not, because
 * the title's own record already answered the question that matters most.
 */
export async function readTitleStatus(
  { mediaType, arrId, seasonScope }: { mediaType: MediaType; arrId: number; seasonScope?: readonly number[] | null },
  deps: ArrDeps = {},
): Promise<
  | { ok: true; status: RequestStatus; progress: DownloadProgress | null; queueOk: boolean }
  | { ok: false; failure: ArrFailure }
> {
  const [title, queue] = await Promise.all([
    mediaType === "tv" ? readSeries(arrId, deps, seasonScope) : readMovie(arrId, deps),
    mediaType === "tv" ? seriesQueued(arrId, deps) : movieQueued(arrId, deps),
  ]);

  if (!title.ok) return { ok: false, failure: title.failure };
  const queued = queue.ok ? queue.queued : false;
  return {
    ok: true,
    status: deriveStatus(title.snapshot, queued),
    progress: queue.ok ? queue.progress : null,
    queueOk: queue.ok,
  };
}

/** Which app answers for a media type, as a value the copy module already knows. */
/** Undo an add. The app names the media type; the seam knows which app that is. */
export function removeTitle(
  { mediaType, arrId }: { mediaType: MediaType; arrId: number },
  deps: ArrDeps = {},
): Promise<{ ok: true } | { ok: false; failure: ArrFailure }> {
  return mediaType === "tv" ? deleteSeries(arrId, deps) : deleteMovie(arrId, deps);
}

export function arrTypeFor(mediaType: MediaType) {
  return integrationFor(mediaType);
}