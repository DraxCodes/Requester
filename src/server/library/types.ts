import type { MediaType } from "@/server/metadata";
import type { LibrarySource } from "@/lib/library";

export type { LibrarySource };

/** Why a media server could not answer, as an id the copy module can own. */
export type LibraryFailure = "unconfigured" | "unreachable" | "refused" | "rejected" | "notfound";

/** The only two servers this seam knows how to hold. */
export type MediaServerKind = LibrarySource;

/**
 * One title as a media server reported it.
 *
 * `sourceItemId` is the server's own id, kept for the future season/episode
 * lane. `seenAt` is added by the snapshot, not by the server.
 */
export type LibraryTitle = {
  sourceItemId: string;
  mediaType: MediaType;
  tmdbId: number;
  title: string;
  year: number | null;
  /** Plex `leafCount` for a show; null for a film or when Plex omitted it. */
  episodeCount: number | null;
  /** The server's genre tags, as it spells them. Empty when it returned none. */
  genres?: string[];
  /** Plex `addedAt`; null when the server omitted it, never a zero-date stand-in. */
  addedAt?: Date | null;
};

/**
 * One playback event the media server recorded.
 *
 * `sourceKey` is the server's stable id for the event (Plex's `historyKey`
 * reduced to its number). It is what makes a re-sweep an upsert. No account,
 * device or address travels with it: the vault counts plays, not people.
 */
export type LibraryPlay = {
  sourceKey: string;
  mediaType: MediaType;
  tmdbId: number;
  viewedAt: Date;
};

/**
 * One episode as a media server reported it.
 *
 * `showTmdbId` is the parent series, resolved by the client from Plex's
 * `grandparentRatingKey`; an episode whose show is not itself a TMDB title is
 * not reported at all.
 */
export type LibraryEpisode = {
  showTmdbId: number;
  sourceItemId: string;
  seasonNumber: number;
  episodeNumber: number;
};

export type OwnedTitle = {
  /** Every configured server that has the title. */
  sources: LibrarySource[];
  /** The successful sync that last saw it. */
  lastSeenAt: Date;
  /** Plex `leafCount` for a show; null for a film or when Plex omitted it. */
  episodeCount: number | null;
};

/** What an admin screen may know about a media server. The secret is masked. */
export type MediaServerSummary = {
  id: string;
  kind: MediaServerKind;
  label: string;
  baseUrl: string;
  maskedSecret: string;
  /** False when `ENCRYPTION_KEY` changed and the stored value no longer opens. */
  readable: boolean;
  lastSyncedAt: Date | null;
  lastSyncError: LibraryFailure | null;
  itemCount: number;
  /** Episodes in the index. Zero on a library synced before the episode sweep. */
  episodeCount: number;
  /** The last successful playback-history sweep; null when none has run. */
  historySyncedAt: Date | null;
  /** Why the last history sweep failed, as an enum id. */
  historyError: LibraryFailure | null;
  /** Playback events currently retained (the sweep keeps thirty days). */
  playCount: number;
  updatedAt: Date;
};

export type SaveMediaServerInput = {
  kind: MediaServerKind;
  label: string;
  baseUrl: string;
  /** Blank means "keep the stored token". */
  secret: string;
};

export type SaveMediaServerResult =
  | { ok: true }
  | { ok: false; error: string; field?: "label" | "baseUrl" | "secret" };

/** Injected by tests and by the request path, which already carries a fetch. */
export type LibraryDeps = {
  fetchImpl?: typeof fetch;
  now?: () => number;
};