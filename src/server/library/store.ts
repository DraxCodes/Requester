import { randomUUID } from "node:crypto";
import {
  and,
  count,
  countDistinct,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  max,
  sql,
} from "drizzle-orm";
import { decryptSecret, encryptSecret, maskSecret } from "@/server/crypto";
import { getDb } from "@/server/db";
import { arrSeries, libraryEpisode, libraryGenre, libraryItem, libraryPlay, mediaServer } from "@/server/db/schema";
import { readSetting, removeSetting, writeSetting } from "@/server/settings/store";
import { normalizeMediaServerUrl } from "./url";
import type {
  LibraryEpisode,
  LibraryFailure,
  LibraryPlay,
  LibraryTitle,
  MediaServerKind,
  MediaServerSummary,
  OwnedTitle,
  SaveMediaServerInput,
  SaveMediaServerResult,
} from "./types";

/**
 * The library index, in rows.
 *
 * No sockets and no sentences: this module is the half of the lane that can be
 * tested with a clock and a file handle. `plex.ts` is the only caller that
 * opens a connection, and it reads its origin and token through here.
 */

type MediaServerRow = typeof mediaServer.$inferSelect;

export type MediaServerLocation = {
  id: string;
  kind: MediaServerKind;
  label: string;
  baseUrl: string;
  /** False when `ENCRYPTION_KEY` changed and the stored value no longer opens. */
  readable: boolean;
  lastSyncedAt: Date | null;
  lastSyncError: LibraryFailure | null;
};

function secretMask(encrypted: string): { masked: string; readable: boolean } {
  try {
    return { masked: maskSecret(decryptSecret(encrypted)), readable: true };
  } catch {
    return { masked: "unreadable", readable: false };
  }
}

function toLocation(row: MediaServerRow): MediaServerLocation {
  return {
    id: row.id,
    kind: row.kind,
    label: row.label,
    baseUrl: row.baseUrl,
    readable: secretMask(row.secretEnc).readable,
    lastSyncedAt: row.lastSyncedAt,
    lastSyncError: (row.lastSyncError as LibraryFailure | null) ?? null,
  };
}

function countItems(mediaServerId: string): number {
  return (
    getDb()
      .select({ n: count() })
      .from(libraryItem)
      .where(eq(libraryItem.mediaServerId, mediaServerId))
      .all()[0]?.n ?? 0
  );
}

function countEpisodes(mediaServerId: string): number {
  return (
    getDb()
      .select({ n: count() })
      .from(libraryEpisode)
      .where(eq(libraryEpisode.mediaServerId, mediaServerId))
      .all()[0]?.n ?? 0
  );
}

function countPlays(mediaServerId: string): number {
  return (
    getDb()
      .select({ n: count() })
      .from(libraryPlay)
      .where(eq(libraryPlay.mediaServerId, mediaServerId))
      .all()[0]?.n ?? 0
  );
}

function toSummary(row: MediaServerRow): MediaServerSummary {
  const secret = secretMask(row.secretEnc);
  return {
    id: row.id,
    kind: row.kind,
    label: row.label,
    baseUrl: row.baseUrl,
    maskedSecret: secret.masked,
    readable: secret.readable,
    lastSyncedAt: row.lastSyncedAt,
    lastSyncError: (row.lastSyncError as LibraryFailure | null) ?? null,
    itemCount: countItems(row.id),
    episodeCount: countEpisodes(row.id),
    historySyncedAt: row.historySyncedAt,
    historyError: (row.historyError as LibraryFailure | null) ?? null,
    playCount: countPlays(row.id),
    updatedAt: row.updatedAt,
  };
}

export function listMediaServers(): MediaServerSummary[] {
  return getDb().select().from(mediaServer).all().map(toSummary);
}

/** Lightweight existence check without decrypting tokens or counting rows. */
export function hasMediaServer(): boolean {
  return (
    getDb()
      .select({ id: mediaServer.id })
      .from(mediaServer)
      .limit(1)
      .all().length > 0
  );
}

/** A stored origin, for the client. Null means "not configured" or "unreadable". */
export function readMediaServer(kind: MediaServerKind): MediaServerLocation | null {
  const row = getDb().select().from(mediaServer).where(eq(mediaServer.kind, kind)).get();
  return row ? toLocation(row) : null;
}

/** Server-side only: the plaintext token. Never returned to a browser. */
export function readMediaServerSecret(kind: MediaServerKind): string | null {
  const row = getDb().select().from(mediaServer).where(eq(mediaServer.kind, kind)).get();
  if (!row) return null;
  try {
    return decryptSecret(row.secretEnc);
  } catch {
    return null;
  }
}

function checkKey(kind: MediaServerKind): string {
  return `media.check.${kind}`;
}

export type MediaCheckStamp = { ok: boolean; at: number };

/** The past-tense memory of a Test, kept beside the arr stamps. */
export function readMediaCheck(kind: MediaServerKind): MediaCheckStamp | null {
  const raw = readSetting(checkKey(kind));
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as { ok?: unknown; at?: unknown };
    if (typeof parsed.ok !== "boolean" || typeof parsed.at !== "number") return null;
    return { ok: parsed.ok, at: parsed.at };
  } catch {
    return null;
  }
}

export function writeMediaCheck(kind: MediaServerKind, ok: boolean, now: number = Date.now()): void {
  writeSetting(checkKey(kind), JSON.stringify({ ok, at: now }));
}

export function clearMediaCheck(kind: MediaServerKind): void {
  removeSetting(checkKey(kind));
}

export function saveMediaServer(input: SaveMediaServerInput): SaveMediaServerResult {
  const label = input.label.trim() || (input.kind === "plex" ? "Plex" : "Jellyfin");
  if (label.length > 60) {
    return { ok: false, error: "Keep the label under 60 characters.", field: "label" };
  }

  const url = normalizeMediaServerUrl(input.baseUrl);
  if (!url.ok) return { ok: false, error: url.error, field: "baseUrl" };

  const existing = getDb().select().from(mediaServer).where(eq(mediaServer.kind, input.kind)).get();
  const secret = input.secret.trim();
  if (!secret && !existing) {
    return { ok: false, error: "Paste the Plex token first.", field: "secret" };
  }

  const now = new Date();
  try {
    if (existing) {
      getDb()
        .update(mediaServer)
        .set({
          label,
          baseUrl: url.value,
          ...(secret ? { secretEnc: encryptSecret(secret) } : {}),
          // A replaced address or token invalidates the old check result, but the
          // index it described stays: the shelf may still show the last library.
          updatedAt: now,
        })
        .where(eq(mediaServer.id, existing.id))
        .run();
    } else {
      getDb()
        .insert(mediaServer)
        .values({
          id: randomUUID(),
          kind: input.kind,
          label,
          baseUrl: url.value,
          secretEnc: encryptSecret(secret),
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }
  } catch {
    return { ok: false, error: "Could not save the media server. Check the container logs." };
  }

  clearMediaCheck(input.kind);
  return { ok: true };
}

/**
 * Replace a server's snapshot in one transaction.
 *
 * Every row the sync saw is stamped with one instant, and anything older than
 * that instant is deleted. The stamp is forced a second past the previous
 * successful run so two syncs in the same second cannot leave a removed title
 * behind — SQLite timestamps are stored to the second.
 *
 * Episodes travel beside the titles rather than inside them because a show's
 * row and its episodes are reported by different Plex requests; a failure
 * between them must not produce a half-replaced library. They share the run's
 * `seenAt`, so the same delete removes a show and its episodes together.
 */
export function replaceLibrarySnapshot(
  mediaServerId: string,
  titles: LibraryTitle[],
  now: number,
  episodes: LibraryEpisode[] = [],
): Date {
  const db = getDb();
  const previous = db.select().from(mediaServer).where(eq(mediaServer.id, mediaServerId)).get();
  const floor = previous?.lastSyncedAt?.getTime() ?? 0;
  const seenAt = new Date(Math.max(now, floor + 1_000));

  db.transaction((tx) => {
    for (const title of titles) {
      tx.insert(libraryItem)
        .values({
          id: randomUUID(),
          mediaServerId,
          sourceItemId: title.sourceItemId,
          mediaType: title.mediaType,
          tmdbId: title.tmdbId,
          title: title.title,
          year: title.year,
          episodeCount: title.episodeCount,
          addedAt: title.addedAt ?? null,
          seenAt,
        })
        .onConflictDoUpdate({
          target: [libraryItem.mediaServerId, libraryItem.mediaType, libraryItem.tmdbId],
          set: {
            sourceItemId: title.sourceItemId,
            title: title.title,
            year: title.year,
            episodeCount: title.episodeCount,
            addedAt: title.addedAt ?? null,
            seenAt,
          },
        })
        .run();

      // Genres are a snapshot of their own. A title that lost a tag keeps the
      // old row until the delete below, which is what makes a re-tag correct.
      for (const genre of title.genres ?? []) {
        tx.insert(libraryGenre)
          .values({
            id: randomUUID(),
            mediaServerId,
            mediaType: title.mediaType,
            tmdbId: title.tmdbId,
            genre,
            seenAt,
          })
          .onConflictDoUpdate({
            target: [
              libraryGenre.mediaServerId,
              libraryGenre.mediaType,
              libraryGenre.tmdbId,
              libraryGenre.genre,
            ],
            set: { seenAt },
          })
          .run();
      }
    }

    for (const episode of episodes) {
      tx.insert(libraryEpisode)
        .values({
          id: randomUUID(),
          mediaServerId,
          showTmdbId: episode.showTmdbId,
          sourceItemId: episode.sourceItemId,
          seasonNumber: episode.seasonNumber,
          episodeNumber: episode.episodeNumber,
          seenAt,
        })
        .onConflictDoUpdate({
          target: [
            libraryEpisode.mediaServerId,
            libraryEpisode.showTmdbId,
            libraryEpisode.seasonNumber,
            libraryEpisode.episodeNumber,
          ],
          set: { sourceItemId: episode.sourceItemId, seenAt },
        })
        .run();
    }

    tx.delete(libraryItem)
      .where(and(eq(libraryItem.mediaServerId, mediaServerId), lt(libraryItem.seenAt, seenAt)))
      .run();
    tx.delete(libraryGenre)
      .where(and(eq(libraryGenre.mediaServerId, mediaServerId), lt(libraryGenre.seenAt, seenAt)))
      .run();
    tx.delete(libraryEpisode)
      .where(
        and(eq(libraryEpisode.mediaServerId, mediaServerId), lt(libraryEpisode.seenAt, seenAt)),
      )
      .run();

    tx.update(mediaServer)
      .set({ lastSyncedAt: seenAt, lastSyncError: null, updatedAt: new Date() })
      .where(eq(mediaServer.id, mediaServerId))
      .run();
  });

  return seenAt;
}

/** A failed sync records the cause and keeps the previous snapshot intact. */
export function recordSyncFailure(mediaServerId: string, failure: LibraryFailure): void {
  getDb()
    .update(mediaServer)
    .set({ lastSyncError: failure, updatedAt: new Date() })
    .where(eq(mediaServer.id, mediaServerId))
    .run();
}

/**
 * Replace the retained playback events for one server.
 *
 * The sweep is the complete window (thirty days, newest first), so deleting
 * the server's rows first is both the prune and the correctness rule: an
 * event Plex no longer reports must not survive. Duplicate keys are collapsed
 * before the insert because the same event can appear on a page boundary.
 *
 * The stamp is forced a second past the previous history run, like the title
 * snapshot, so two sweeps in one second are distinguishable.
 */
export function replacePlayHistory(
  mediaServerId: string,
  plays: LibraryPlay[],
  now: number,
): Date {
  const db = getDb();
  const previous = db.select().from(mediaServer).where(eq(mediaServer.id, mediaServerId)).get();
  const floor = previous?.historySyncedAt?.getTime() ?? 0;
  const seenAt = new Date(Math.max(now, floor + 1_000));
  const byKey = new Map(plays.map((play) => [play.sourceKey, play]));

  db.transaction((tx) => {
    tx.delete(libraryPlay).where(eq(libraryPlay.mediaServerId, mediaServerId)).run();
    for (const play of byKey.values()) {
      tx.insert(libraryPlay)
        .values({
          id: randomUUID(),
          mediaServerId,
          sourceKey: play.sourceKey,
          mediaType: play.mediaType,
          tmdbId: play.tmdbId,
          viewedAt: play.viewedAt,
          seenAt,
        })
        .run();
    }
    tx.update(mediaServer)
      .set({ historySyncedAt: seenAt, historyError: null, updatedAt: new Date() })
      .where(eq(mediaServer.id, mediaServerId))
      .run();
  });

  return seenAt;
}

/** A failed history sweep keeps the last plays and records only the cause. */
export function recordHistoryFailure(mediaServerId: string, failure: LibraryFailure): void {
  getDb()
    .update(mediaServer)
    .set({ historyError: failure, updatedAt: new Date() })
    .where(eq(mediaServer.id, mediaServerId))
    .run();
}

type OwnedRow = {
  kind: MediaServerKind;
  mediaType: "movie" | "tv";
  tmdbId: number;
  seenAt: Date;
  episodeCount: number | null;
};

function mergeInto(map: Map<string, OwnedTitle>, row: OwnedRow): void {
  const key = `${row.mediaType}:${row.tmdbId}`;
  const existing = map.get(key);
  if (!existing) {
    map.set(key, {
      sources: [row.kind],
      lastSeenAt: row.seenAt,
      episodeCount: row.episodeCount,
    });
    return;
  }

  if (!existing.sources.includes(row.kind)) existing.sources.push(row.kind);
  if (row.seenAt > existing.lastSeenAt) existing.lastSeenAt = row.seenAt;
  if (existing.episodeCount === null) existing.episodeCount = row.episodeCount;
}

/**
 * One batch read for a page of cards.
 *
 * The caller passes the exact titles it is about to draw; the query is bounded
 * by their TMDB ids and the merge happens in memory. A page never asks per
 * poster, and a title that happens to share a TMDB id with the other media type
 * cannot be tagged by accident, because the key carries the type.
 */
export function ownedForTitles(
  titles: Array<{ mediaType: "movie" | "tv"; tmdbId: number }>,
): Map<string, OwnedTitle> {
  const idsByType = new Map<"movie" | "tv", Set<number>>([
    ["movie", new Set()],
    ["tv", new Set()],
  ]);
  for (const title of titles) idsByType.get(title.mediaType)?.add(title.tmdbId);

  const owned = new Map<string, OwnedTitle>();
  const db = getDb();
  for (const [mediaType, ids] of idsByType) {
    if (ids.size === 0) continue;
    const rows = db
      .select({
        kind: mediaServer.kind,
        mediaType: libraryItem.mediaType,
        tmdbId: libraryItem.tmdbId,
        seenAt: libraryItem.seenAt,
        episodeCount: libraryItem.episodeCount,
      })
      .from(libraryItem)
      .innerJoin(mediaServer, eq(libraryItem.mediaServerId, mediaServer.id))
      .where(and(eq(libraryItem.mediaType, mediaType), inArray(libraryItem.tmdbId, [...ids])))
      .all();

    for (const row of rows) mergeInto(owned, row);
  }
  return owned;
}

export function ownedTitle(mediaType: "movie" | "tv", tmdbId: number): OwnedTitle | null {
  const rows = getDb()
    .select({
      kind: mediaServer.kind,
      mediaType: libraryItem.mediaType,
      tmdbId: libraryItem.tmdbId,
      seenAt: libraryItem.seenAt,
      episodeCount: libraryItem.episodeCount,
    })
    .from(libraryItem)
    .innerJoin(mediaServer, eq(libraryItem.mediaServerId, mediaServer.id))
    .where(and(eq(libraryItem.mediaType, mediaType), eq(libraryItem.tmdbId, tmdbId)))
    .all();

  if (rows.length === 0) return null;
  const owned = new Map<string, OwnedTitle>();
  for (const row of rows) mergeInto(owned, row);
  return owned.get(`${mediaType}:${tmdbId}`) ?? null;
}

/**
 * Whether the index has ever seen an episode of this show.
 *
 * This is the gate for the word *Missing*. A show synced by lane 7 has title
 * rows but no episode rows, and every episode would look absent; the season
 * page must stay silent rather than claim a library it never read.
 */
export function hasEpisodeIndex(showTmdbId: number): boolean {
  return (
    getDb()
      .select({ id: libraryEpisode.id })
      .from(libraryEpisode)
      .where(eq(libraryEpisode.showTmdbId, showTmdbId))
      .limit(1)
      .all().length > 0
  );
}

export type OwnedEpisode = {
  episodeNumber: number;
  /** The successful sync that last saw it. */
  seenAt: Date;
};

/**
 * The episodes of one season the index holds, deduplicated by number.
 *
 * Two servers may both own an episode; the season page only asks whether the
 * number is present, so the newest sighting answers for both.
 */
export function episodesForSeason(showTmdbId: number, seasonNumber: number): OwnedEpisode[] {
  const rows = getDb()
    .select({
      episodeNumber: libraryEpisode.episodeNumber,
      seenAt: libraryEpisode.seenAt,
    })
    .from(libraryEpisode)
    .where(
      and(
        eq(libraryEpisode.showTmdbId, showTmdbId),
        eq(libraryEpisode.seasonNumber, seasonNumber),
      ),
    )
    .all();

  const merged = new Map<number, OwnedEpisode>();
  for (const row of rows) {
    const existing = merged.get(row.episodeNumber);
    if (!existing || row.seenAt > existing.seenAt) merged.set(row.episodeNumber, row);
  }
  return [...merged.values()];
}

/** Owned episode numbers per season for one show. Empty when nothing is indexed. */
export function episodeCountsBySeason(showTmdbId: number): Map<number, number> {
  const rows = getDb()
    .select({
      seasonNumber: libraryEpisode.seasonNumber,
      owned: countDistinct(libraryEpisode.episodeNumber),
    })
    .from(libraryEpisode)
    .where(eq(libraryEpisode.showTmdbId, showTmdbId))
    .groupBy(libraryEpisode.seasonNumber)
    .all();

  return new Map(rows.map((row) => [row.seasonNumber, row.owned]));
}
/* ------------------------------------------------------------------------- */
/* The media vault's reads. Every one is a bounded aggregate or a limited     */
/* list; the page never loads a table to count it.                           */
/* ------------------------------------------------------------------------- */

export type LibraryCounts = {
  movies: number;
  series: number;
  episodes: number;
  /** Plays in the last seven days, across every retained server. */
  plays: number;
};

const WEEK_MS = 7 * 86_400_000;

export function libraryCounts(now: number = Date.now()): LibraryCounts {
  const db = getDb();
  const counts = { movies: 0, series: 0, episodes: 0, plays: 0 };

  for (const row of db
    .select({ mediaType: libraryItem.mediaType, n: count() })
    .from(libraryItem)
    .groupBy(libraryItem.mediaType)
    .all()) {
    if (row.mediaType === "movie") counts.movies = row.n;
    else counts.series = row.n;
  }

  counts.episodes =
    db.select({ n: count() }).from(libraryEpisode).all()[0]?.n ?? 0;
  counts.plays =
    db
      .select({ n: count() })
      .from(libraryPlay)
      .where(gte(libraryPlay.viewedAt, new Date(now - WEEK_MS)))
      .all()[0]?.n ?? 0;

  return counts;
}

export type GenreCount = { genre: string; mediaType: "movie" | "tv"; count: number };

/**
 * Title counts per genre and kind. A title with four genres counts in four
 * rows, which is why the page says a title can be in more than one.
 */
export function genreCounts(): GenreCount[] {
  return getDb()
    .select({
      genre: libraryGenre.genre,
      mediaType: libraryGenre.mediaType,
      n: countDistinct(sql`${libraryGenre.mediaType} || ':' || ${libraryGenre.tmdbId}`),
    })
    .from(libraryGenre)
    .groupBy(libraryGenre.genre, libraryGenre.mediaType)
    .all()
    .map((row) => ({ genre: row.genre, mediaType: row.mediaType, count: row.n }));
}

export type PopularTitle = {
  mediaType: "movie" | "tv";
  tmdbId: number;
  title: string | null;
  plays: number;
};

/** The most-played titles since `since`, across every server. */
export function popularTitles(since: number, limit: number): PopularTitle[] {
  const db = getDb();
  const grouped = db
    .select({
      mediaType: libraryPlay.mediaType,
      tmdbId: libraryPlay.tmdbId,
      plays: count(),
    })
    .from(libraryPlay)
    .where(gte(libraryPlay.viewedAt, new Date(since)))
    .groupBy(libraryPlay.mediaType, libraryPlay.tmdbId)
    .orderBy(desc(count()))
    .limit(limit)
    .all();

  if (grouped.length === 0) return [];

  const ids = [...new Set(grouped.map((row) => row.tmdbId))];
  const names = new Map<string, string>();
  for (const row of db
    .select({
      mediaType: libraryItem.mediaType,
      tmdbId: libraryItem.tmdbId,
      title: libraryItem.title,
    })
    .from(libraryItem)
    .where(inArray(libraryItem.tmdbId, ids))
    .all()) {
    names.set(`${row.mediaType}:${row.tmdbId}`, row.title);
  }

  return grouped.map((row) => ({
    ...row,
    title: names.get(`${row.mediaType}:${row.tmdbId}`) ?? null,
  }));
}

export type RecentAddition = {
  mediaType: "movie" | "tv";
  tmdbId: number;
  title: string;
  /** The server's year when it reported one; the card's meta line wants it. */
  year: number | null;
  addedAt: Date;
};

/**
 * The newest additions by Plex `addedAt`, one row per title.
 *
 * The query is limited before the in-memory dedupe; a title on two servers is
 * two rows, so the limit is generous enough to still fill a short list.
 *
 * `mediaType` narrows the read itself rather than a slice after it: a caller
 * that asked for twelve series should not receive twelve films and an apology.
 */
export function recentlyAdded(
  limit: number,
  { mediaType }: { mediaType?: "movie" | "tv" } = {},
): RecentAddition[] {
  const rows = getDb()
    .select({
      mediaType: libraryItem.mediaType,
      tmdbId: libraryItem.tmdbId,
      title: libraryItem.title,
      year: libraryItem.year,
      addedAt: libraryItem.addedAt,
    })
    .from(libraryItem)
    .where(
      mediaType
        ? and(isNotNull(libraryItem.addedAt), eq(libraryItem.mediaType, mediaType))
        : isNotNull(libraryItem.addedAt),
    )
    .orderBy(desc(libraryItem.addedAt))
    .limit(Math.max(limit * 3, limit))
    .all();

  const seen = new Set<string>();
  const out: RecentAddition[] = [];
  for (const row of rows) {
    if (!row.addedAt) continue;
    const key = `${row.mediaType}:${row.tmdbId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      mediaType: row.mediaType,
      tmdbId: row.tmdbId,
      title: row.title,
      year: row.year,
      addedAt: row.addedAt,
    });
    if (out.length === limit) break;
  }
  return out;
}

export type UntrackedSeries = { tmdbId: number; title: string };

/**
 * Series in the media library that the given Sonarr instance does not track.
 *
 * The comparison is TMDB id, the only identity both sides share. A Sonarr
 * snapshot must exist before this is called: an empty table would otherwise
 * call the whole library untracked.
 */
export function seriesNotInSonarr(
  integrationId: string,
  limit: number,
): { total: number; rows: UntrackedSeries[] } {
  const db = getDb();
  const where = and(
    eq(libraryItem.mediaType, "tv"),
    isNull(arrSeries.id),
  );
  const join = and(
    eq(arrSeries.tmdbId, libraryItem.tmdbId),
    eq(arrSeries.integrationId, integrationId),
  );

  const total =
    db
      .select({ n: countDistinct(libraryItem.tmdbId) })
      .from(libraryItem)
      .leftJoin(arrSeries, join)
      .where(where)
      .all()[0]?.n ?? 0;

  const rows = db
    .select({ tmdbId: libraryItem.tmdbId, title: libraryItem.title })
    .from(libraryItem)
    .leftJoin(arrSeries, join)
    .where(where)
    .groupBy(libraryItem.tmdbId, libraryItem.title)
    .orderBy(libraryItem.title)
    .limit(limit)
    .all();

  return { total, rows };
}
