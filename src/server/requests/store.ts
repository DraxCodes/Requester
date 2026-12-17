import { randomUUID } from "node:crypto";
import { and, count, desc, eq, ne } from "drizzle-orm";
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
        // A person's tap upgrades a probe's discovery and clears stale withdrawal/decision
        // fields; a probe never downgrades a row somebody asked for.
        ...(origin === "asked"
          ? {
              origin,
              requestedBy,
              createdAt: now,
              decidedBy: null,
              decidedAt: null,
              estimatedBytes: null,
              qualityProfileId: null,
            }
          : {}),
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
  arrId,
  status,
  checkedAt,
  stale,
  lastError,
}: {
  id: string;
  arrId?: number | null;
  status?: RequestStatus;
  checkedAt: Date;
  stale: boolean;
  lastError: string | null;
}): void {
  getDb()
    .update(request)
    .set({
      ...(arrId !== undefined ? { arrId } : {}),
      ...(status ? { status } : {}),
      statusCheckedAt: checkedAt,
      statusStale: stale,
      lastError,
      updatedAt: new Date(),
    })
    .where(eq(request.id, id))
    .run();
}

/**
 * Atomically mark a row `ready` if it is not already `ready`.
 *
 * Returns true only for the single caller that performed the transition, which
 * prevents duplicate webhook notifications under concurrent refreshes.
 */
export function transitionToReady({
  id,
  checkedAt,
}: {
  id: string;
  checkedAt: Date;
}): boolean {
  const result = getDb()
    .update(request)
    .set({
      status: "ready",
      statusCheckedAt: checkedAt,
      statusStale: false,
      lastError: null,
      updatedAt: new Date(),
    })
    .where(and(eq(request.id, id), ne(request.status, "ready")))
    .run();
  return result.changes === 1;
}

/**
 * Hold an ask that needs a person.
 *
 * The row is written before anything is sent, so the queue reads from one place
 * and a pending row can never pass for progress: `arr_id` is null and stays null
 * until an admin approves. The chosen profile travels with the estimate because
 * approval has to send the copy that was refused, not whatever setup says by
 * then.
 *
 * Upsert like `recordRequest`: a retry after a withdrawal reuses the row, and a
 * re-ask after a decline clears the old decision rather than stacking a second
 * row the unique index would refuse.
 */
export function recordPending({
  mediaType,
  tmdbId,
  requestedBy,
  estimatedBytes,
  qualityProfileId,
  seasonScope = null,
}: {
  mediaType: MediaType;
  tmdbId: number;
  requestedBy: string | null;
  estimatedBytes: number | null;
  qualityProfileId: number | null;
  seasonScope?: readonly number[] | null;
}): RequestRow {
  const now = new Date();
  const scope =
    seasonScope && seasonScope.length > 0 ? JSON.stringify([...seasonScope].sort((a, b) => a - b)) : null;

  getDb()
    .insert(request)
    .values({
      id: randomUUID(),
      mediaType,
      tmdbId,
      arrId: null,
      status: "pending",
      statusCheckedAt: null,
      statusStale: false,
      lastError: null,
      requestedBy,
      origin: "asked",
      seasonScope: scope,
      estimatedBytes,
      qualityProfileId,
      decidedBy: null,
      decidedAt: null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [request.mediaType, request.tmdbId],
      set: {
        arrId: null,
        status: "pending",
        statusCheckedAt: null,
        statusStale: false,
        lastError: null,
        requestedBy,
        origin: "asked",
        seasonScope: scope,
        estimatedBytes,
        qualityProfileId,
        decidedBy: null,
        decidedAt: null,
        createdAt: now,
        updatedAt: now,
      },
    })
    .run();

  const row = readRequest(mediaType, tmdbId);
  if (!row) throw new Error("request row disappeared after pending upsert");
  return row;
}

/**
 * The admin's word, and only theirs.
 *
 * Separate from `recordStatus` on purpose: a refresh writes the word arr proved,
 * and no refresh may write who decided. This is the one writer of `decided_by`
 * and `decided_at`.
 */
export function recordDecision({
  id,
  status,
  decidedBy,
  decidedAt,
}: {
  id: string;
  status: "requested" | "declined";
  decidedBy: string | null;
  decidedAt: Date;
}): boolean {
  const result = getDb()
    .update(request)
    .set({ status, decidedBy, decidedAt, updatedAt: decidedAt })
    .where(and(eq(request.id, id), eq(request.status, "pending")))
    .run();
  return result.changes > 0;
}

/**
 * An approved ask, after arr answered with an id.
 *
 * One write, so there is no instant where the row is approved but has no arr id
 * or has an id but still says pending. Guarded by `status = 'pending'` so
 * concurrent approve/decline calls cannot overwrite each other.
 */
export function recordApproval({
  id,
  arrId,
  decidedBy,
  decidedAt,
  statusCheckedAt = decidedAt,
}: {
  id: string;
  arrId: number;
  decidedBy: string | null;
  decidedAt: Date;
  /** Pass `null` when adopting an existing library title so an immediate refresh is not TTL-blocked. */
  statusCheckedAt?: Date | null;
}): boolean {
  const result = getDb()
    .update(request)
    .set({
      arrId,
      status: "requested",
      statusCheckedAt,
      statusStale: false,
      lastError: null,
      decidedBy,
      decidedAt,
      updatedAt: decidedAt,
    })
    .where(and(eq(request.id, id), eq(request.status, "pending")))
    .run();
  return result.changes > 0;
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