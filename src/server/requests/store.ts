import { randomUUID } from "node:crypto";
import { and, count, desc, eq } from "drizzle-orm";
import { getDb } from "@/server/db";
import { request } from "@/server/db/schema";
import type { MediaType } from "@/server/metadata";
import type { RequestStatus } from "@/lib/request-copy";

/**
 * The row, and nothing else. No sockets and no sentences: this module is the
 * part of the lane that can be tested with a clock and a file handle.
 */

export type RequestRow = typeof request.$inferSelect;

export function readRequest(mediaType: MediaType, tmdbId: number): RequestRow | null {
  return (
    getDb()
      .select()
      .from(request)
      .where(and(eq(request.mediaType, mediaType), eq(request.tmdbId, tmdbId)))
      .get() ?? null
  );
}

/**
 * Record a definite answer.
 *
 * Upsert, not insert: a title that failed before has a row, and the retry must
 * reuse it — the unique index would otherwise turn a retry into a lost write.
 * `arrId` is only overwritten when this call has one, so a later failure cannot
 * erase the id that proves something was accepted.
 */
export function recordRequest({
  mediaType,
  tmdbId,
  arrId,
  status,
  requestedBy,
  checkedAt,
  origin = "asked",
  seasonScope = null,
}: {
  mediaType: MediaType;
  tmdbId: number;
  arrId: number;
  status: RequestStatus;
  requestedBy: string | null;
  checkedAt: Date | null;
  /** `asked` for a person's tap, `arr` for the proactive probe. */
  origin?: "asked" | "arr";
  /** The seasons asked for, or null for the whole series. */
  seasonScope?: readonly number[] | null;
}): RequestRow {
  const now = new Date();
  getDb()
    .insert(request)
    .values({
      id: randomUUID(),
      mediaType,
      tmdbId,
      arrId,
      status,
      statusCheckedAt: checkedAt,
      statusStale: false,
      lastError: null,
      requestedBy,
      origin,
      seasonScope: seasonScope && seasonScope.length > 0 ? JSON.stringify([...seasonScope].sort((a, b) => a - b)) : null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [request.mediaType, request.tmdbId],
      set: {
        arrId,
        status,
        statusCheckedAt: checkedAt,
        statusStale: false,
        lastError: null,
        seasonScope: seasonScope && seasonScope.length > 0 ? JSON.stringify([...seasonScope].sort((a, b) => a - b)) : null,
        // A person's tap upgrades a probe's discovery; a probe never downgrades
        // a row somebody asked for.
        ...(origin === "asked" ? { origin } : {}),
        updatedAt: now,
      },
    })
    .run();

  const row = readRequest(mediaType, tmdbId);
  if (!row) throw new Error("request row disappeared after upsert");
  return row;
}

/** Record a read of arr's state, with or without a socket having answered. */
export function recordStatus({
  id,
  status,
  checkedAt,
  stale,
  lastError,
}: {
  id: string;
  status?: RequestStatus;
  checkedAt: Date;
  stale: boolean;
  lastError: string | null;
}): void {
  getDb()
    .update(request)
    .set({ ...(status ? { status } : {}), statusCheckedAt: checkedAt, statusStale: stale, lastError, updatedAt: new Date() })
    .where(eq(request.id, id))
    .run();
}

/** Newest first: the list is ordered by when somebody asked. */
export function listRequestRows(): RequestRow[] {
  return getDb().select().from(request).orderBy(desc(request.createdAt)).all();
}

/**
 * One page of the list, for a surface that may grow.
 *
 * `limit`/`offset` are integers supplied by `parsePage`; the listers that read
 * every row stay for `/requests`, which is a different surface and out of this
 * lane's scope.
 */
export function listRequestRowsPage({
  limit,
  offset,
  status,
}: {
  limit: number;
  offset: number;
  status?: RequestStatus;
}): RequestRow[] {
  return getDb()
    .select()
    .from(request)
    .where(status ? eq(request.status, status) : undefined)
    .orderBy(desc(request.createdAt))
    .limit(limit)
    .offset(offset)
    .all();
}

export function countRequestRows(status?: RequestStatus): number {
  return (
    getDb()
      .select({ n: count() })
      .from(request)
      .where(status ? eq(request.status, status) : undefined)
      .all()[0]?.n ?? 0
  );
}

/** The whole table, as a number. Never a row array. */
export function countRequests(): number {
  return countRequestRows();
}