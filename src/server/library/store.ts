import { randomUUID } from "node:crypto";
import { and, count, eq, inArray, lt } from "drizzle-orm";
import { decryptSecret, encryptSecret, maskSecret } from "@/server/crypto";
import { getDb } from "@/server/db";
import { libraryItem, mediaServer } from "@/server/db/schema";
import { readSetting, removeSetting, writeSetting } from "@/server/settings/store";
import { normalizeMediaServerUrl } from "./url";
import type {
  LibraryFailure,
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
    updatedAt: row.updatedAt,
  };
}

export function listMediaServers(): MediaServerSummary[] {
  return getDb().select().from(mediaServer).all().map(toSummary);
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
 */
export function replaceLibrarySnapshot(
  mediaServerId: string,
  titles: LibraryTitle[],
  now: number,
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
          seenAt,
        })
        .onConflictDoUpdate({
          target: [libraryItem.mediaServerId, libraryItem.mediaType, libraryItem.tmdbId],
          set: {
            sourceItemId: title.sourceItemId,
            title: title.title,
            year: title.year,
            episodeCount: title.episodeCount,
            seenAt,
          },
        })
        .run();
    }

    tx.delete(libraryItem)
      .where(and(eq(libraryItem.mediaServerId, mediaServerId), lt(libraryItem.seenAt, seenAt)))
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
  const wanted = new Set(titles.map((title) => `${title.mediaType}:${title.tmdbId}`));
  if (wanted.size === 0) return new Map();

  const ids = Array.from(new Set(titles.map((title) => title.tmdbId)));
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
    .where(inArray(libraryItem.tmdbId, ids))
    .all();

  const owned = new Map<string, OwnedTitle>();
  for (const row of rows) {
    if (!wanted.has(`${row.mediaType}:${row.tmdbId}`)) continue;
    mergeInto(owned, row);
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