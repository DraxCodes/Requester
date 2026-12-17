import { relativeTime } from "@/server/settings";
import type { AvailabilityMap } from "@/lib/library";
import { fetchPlexLibrary } from "./plex";
import {
  episodeCountsBySeason,
  episodesForSeason,
  hasEpisodeIndex,
  hasMediaServer,
  listMediaServers,
  ownedForTitles,
  ownedTitle,
  readMediaCheck,
  readMediaServer,
  recordHistoryFailure,
  recordSyncFailure,
  replaceLibrarySnapshot,
  replacePlayHistory,
  saveMediaServer,
  writeMediaCheck,
  clearMediaCheck,
} from "./store";
import type {
  LibraryDeps,
  LibraryFailure,
  LibrarySource,
  MediaServerSummary,
  OwnedTitle,
} from "./types";

/**
 * The library seam.
 *
 * Pages ask `ownedTitle` / `ownedForTitles`, which are SQLite reads. A sync is
 * the only thing that waits on a media server, and only two callers run one:
 * the admin's **Sync now**, and `createRequest` when the index is older than the
 * TTL. That split is the lane's promise: a render never waits on Plex, and a
 * duplicate request is worth one sync.
 */

export { hasMediaServer, listMediaServers, ownedForTitles, ownedTitle, readMediaCheck, saveMediaServer, writeMediaCheck, clearMediaCheck };
export {
  genreCounts,
  libraryCounts,
  popularTitles,
  recentlyAdded,
  seriesNotInSonarr,
} from "./store";
export {
  RECENT_RAIL_LIMIT,
  hydrateRecentAdditions,
  recentAdditionsForShelf,
} from "./recent";
export type { RecentShelf } from "./recent";
export type {
  GenreCount,
  LibraryCounts,
  PopularTitle,
  RecentAddition,
  UntrackedSeries,
} from "./store";
export type {
  LibraryDeps,
  LibraryEpisode,
  LibraryFailure,
  LibrarySource,
  LibraryTitle,
  MediaServerKind,
  MediaServerSummary,
  OwnedTitle,
  SaveMediaServerInput,
  SaveMediaServerResult,
} from "./types";
export { normalizeMediaServerUrl } from "./url";
export { testPlex } from "./plex";

export const SYNC_TTL_MS = 15 * 60 * 1000;

/**
 * The one batch a page runs: `(mediaType, tmdbId)` in, the sources for each
 * owned title out. Cards then look themselves up by key.
 */
export function availabilityForTitles(
  titles: Array<{ mediaType: "movie" | "tv"; tmdbId: number }>,
): AvailabilityMap {
  const map: AvailabilityMap = new Map();
  for (const [key, owned] of ownedForTitles(titles)) map.set(key, owned.sources);
  // A title that is not owned has no entry; the card renders no tag. Keeping the
  // map sparse means "not owned" and "not asked" cannot look different.
  return map;
}

/**
 * The episodes of one season the index holds, and whether it holds any at all.
 *
 * `indexed` is what makes *Missing* sayable. A show with no episode rows — never
 * swept, or synced by lane 7 — returns `indexed: false`, and the page draws no
 * claim rather than calling every episode absent.
 */
export function seasonAvailability(
  tmdbId: number,
  seasonNumber: number,
): { indexed: boolean; owned: Set<number> } {
  const episodes = episodesForSeason(tmdbId, seasonNumber);
  if (episodes.length > 0) {
    return { indexed: true, owned: new Set(episodes.map((episode) => episode.episodeNumber)) };
  }
  // An empty season is only distinguishable from an unswept show by asking
  // whether the show has episodes anywhere; that second read is the rare case.
  return { indexed: hasEpisodeIndex(tmdbId), owned: new Set() };
}

/** Owned episode numbers per season, or null when the show has no index. */
export function seasonOwnership(tmdbId: number): Map<number, number> | null {
  const counts = episodeCountsBySeason(tmdbId);
  return counts.size > 0 ? counts : null;
}

export type SyncOutcome =
  | {
      ok: true;
      titles: number;
      episodes: number;
      /** Playback events retained after this sweep. */
      plays: number;
      /**
       * The history half; a failure here does not undo the title snapshot.
       * Null when the caller asked for the inventory only (the request path).
       */
      history: { ok: true } | { ok: false; failure: LibraryFailure } | null;
      seenAt: Date;
    }
  | { ok: false; failure: LibraryFailure };

/**
 * Run one full Plex snapshot.
 *
 * The fetch happens before the transaction, so a half-read library can never
 * replace a complete one. On failure the old rows and `last_synced_at` stay put
 * and only the cause is recorded — a Plex outage must not empty the shelf's
 * tags.
 */
export async function syncPlex(
  deps: LibraryDeps = {},
  options: { withHistory?: boolean } = {},
): Promise<SyncOutcome> {
  const server = readMediaServer("plex");
  if (!server || !server.readable) return { ok: false, failure: "unconfigured" };

  const result = await fetchPlexLibrary(deps, options);
  if (!result.ok) {
    recordSyncFailure(server.id, result.failure);
    return { ok: false, failure: result.failure };
  }

  const now = deps.now?.() ?? Date.now();
  const seenAt = replaceLibrarySnapshot(server.id, result.titles, now, result.episodes);

  // The two halves are independent: a Plex server that refuses its history
  // endpoint still has a usable inventory, and the last play snapshot remains
  // the best answer until the next sweep.
  let history: { ok: true } | { ok: false; failure: LibraryFailure } | null = null;
  if (result.history !== null) {
    if (result.history.ok) {
      replacePlayHistory(server.id, result.history.plays, now);
      history = { ok: true };
    } else {
      recordHistoryFailure(server.id, result.history.failure);
      history = { ok: false, failure: result.history.failure };
    }
  }

  const plays = listMediaServers().find((row) => row.id === server.id)?.playCount ?? 0;

  return {
    ok: true,
    titles: result.titles.length,
    episodes: result.episodes.length,
    plays,
    history,
    seenAt,
  };
}

/** True when a readable Plex row exists, which is what makes a sync possible. */
export function plexConfigured(): boolean {
  const server = readMediaServer("plex");
  return server !== null && server.readable;
}

const FAILED_SYNC_COOLDOWN_MS = 5 * 60 * 1000;
let plexRefreshInFlight: Promise<void> | null = null;
const failedSyncAt = new Map<string, number>();

/** Test seam: clear in-flight Plex refresh and failure cooldown state. */
export function resetPlexFreshState(): void {
  plexRefreshInFlight = null;
  failedSyncAt.clear();
}

/**
 * Refresh the index before a request decides.
 *
 * A title page never calls this. A tap does, because asking arr about a film
 * Plex already has is the duplicate the lane exists to prevent. A failed sync
 * is not an error the person sees: the previous index is still the best answer
 * we have, and arr remains the fallback.
 *
 * Uses an in-flight singleton promise so concurrent requests share one sync,
 * and a failure cooldown so an offline Plex server is not hammered on every tap.
 */
export function ensurePlexFresh(deps: LibraryDeps = {}): Promise<void> {
  if (plexRefreshInFlight) return plexRefreshInFlight;

  const server = readMediaServer("plex");
  if (!server || !server.readable) return Promise.resolve();

  const now = deps.now?.() ?? Date.now();
  const last = server.lastSyncedAt?.getTime() ?? 0;
  if (now - last < SYNC_TTL_MS) return Promise.resolve();

  const lastFailed = failedSyncAt.get(server.id);
  if (lastFailed !== undefined && now >= lastFailed && now - lastFailed < FAILED_SYNC_COOLDOWN_MS) {
    return Promise.resolve();
  }

  // Titles only. The request path must not decide to sweep a non-admin's
  // playback history; the admin's Refresh is where that half belongs.
  const promise = syncPlex(deps, { withHistory: false })
    .then((outcome) => {
      if (outcome.ok) failedSyncAt.delete(server.id);
      else failedSyncAt.set(server.id, deps.now?.() ?? now);
    })
    .catch(() => {
      failedSyncAt.set(server.id, deps.now?.() ?? now);
    })
    .finally(() => {
      if (plexRefreshInFlight === promise) plexRefreshInFlight = null;
    });

  plexRefreshInFlight = promise;
  return promise;
}

/** `1,234 titles` — the count is an inventory, so it reads as one. */
function titleCount(count: number): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? "title" : "titles"}`;
}

function episodeCount(count: number): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? "episode" : "episodes"}`;
}

/**
 * The admin card's freshness line.
 *
 * A failed sync keeps the old snapshot, so the sentence says both facts instead
 * of pretending either is the other. It names no URL, body or token.
 */
export function mediaSyncLine(summary: MediaServerSummary | null, now: number = Date.now()): string | null {
  if (!summary) return null;

  const name = summary.label;
  if (summary.lastSyncError) {
    return summary.lastSyncedAt
      ? `Couldn’t reach ${name}. Showing the last synced library.`
      : `Couldn’t reach ${name}. Nothing has been synced yet.`;
  }

  if (!summary.lastSyncedAt) return "Not synced yet";
  // Titles alone answer "is the library here"; episodes answer "what is inside
  // it", and a lane-7 snapshot has none to report.
  const parts = [titleCount(summary.itemCount)];
  if (summary.episodeCount > 0) parts.push(episodeCount(summary.episodeCount));
  return `Last synced ${relativeTime(summary.lastSyncedAt.getTime(), now)} · ${parts.join(" · ")}`;
}

/** The one line above the Plex form, in the arr check-stamp voice. */
export function mediaCheckLine(summary: MediaServerSummary | null, check: { ok: boolean; at: number } | null, now: number = Date.now()): string | null {
  if (!summary) return null;
  if (!check) return "Not tested yet";
  return check.ok
    ? `Last check passed · ${relativeTime(check.at, now)}`
    : `Last check failed · ${relativeTime(check.at, now)}`;
}

/** A Test result, in a sentence. The token never appears. */
export function mediaTestMessage(
  result: ({ ok: true; sections: number } | { ok: false; failure: LibraryFailure; error?: string }) & {
    attempted?: boolean;
  },
  kind: "plex" | "jellyfin" = "plex",
): string {
  const name = kind === "plex" ? "Plex" : "Jellyfin";
  if (result.ok) {
    return result.sections === 1
      ? `${name} answered. One library can be read.`
      : `${name} answered. ${result.sections} libraries can be read.`;
  }

  if (result.error) return result.error;

  switch (result.failure) {
    case "unconfigured":
      return `Paste the ${name} token first, then test again.`;
    case "unreachable":
      return `Couldn’t reach that address. Is ${name} running and on the same network?`;
    case "refused":
      return `${name} rejected that token. Copy it again from Plex Web → Get Info → View XML.`;
    case "notfound":
      return `That address answered, but not with a ${name} library. Check the URL and port.`;
    case "rejected":
      return `${name} answered but would not list its libraries. Check the token’s access.`;
  }
}