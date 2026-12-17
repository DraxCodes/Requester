import { and, count, eq, gt, gte, inArray, lte, sql } from "drizzle-orm";
import { getDb } from "@/server/db";
import { request, session, user } from "@/server/db/schema";
import { countActiveAdmins } from "@/server/auth/users";
import { readCachedTitle } from "@/server/metadata";
import type { RequestFailure, RequestStatus, RequestWord } from "@/lib/request-copy";
import { listRequestRowsPage, type RequestRow } from "@/server/requests/store";

/**
 * The overview's numbers, from SQL and nothing else.
 *
 * Every value here is one of: a `count(*)`, a `group by` over a bounded window,
 * or a `limit`ed list. No screen loads a table to count it, and no aggregate
 * groups by a person, an address or a device — the instance keeps no event log,
 * and the panel must not imply one.
 *
 * The one time series is `request.created_at`: when somebody asked. It is
 * aligned to UTC weeks so the buckets do not shift with the server's locale.
 */

export type StatusCounts = {
  requested: number;
  downloading: number;
  ready: number;
  failed: number;
  /** Counted so a withdrawn request is neither "on its way" nor "needs attention". */
  cancelled: number;
  /** Waiting on an admin's decision: the queue's number, not progress. */
  pending: number;
  /** Counted so a refused ask is not mistaken for a failure to fetch it. */
  declined: number;
};

export type WeekBucket = {
  /** Epoch ms of Monday 00:00 UTC. */
  start: number;
  movie: number;
  tv: number;
};

export type AdminRequestItem = {
  id: string;
  mediaType: "movie" | "tv";
  tmdbId: number;
  title: string | null;
  status: RequestWord;
  /** First name, resolved for the sentence; the id never reaches the screen. */
  requestedBy: string | null;
  /** `asked` for a tap, `arr` for a title the probe found already tracked. */
  origin: "asked" | "arr";
  createdAt: Date;
  lastError: RequestFailure | null;
};

export type AccountCounts = { total: number; admins: number; banned: number };

export type Overview = {
  total: number;
  thisWeek: number;
  statuses: StatusCounts;
  /** Always eight, oldest first, with zero weeks included. */
  weeks: WeekBucket[];
  accounts: AccountCounts;
  activeSessions: number;
};

const WEEK_MS = 7 * 86_400_000;
const WEEK_COUNT = 8;
const MAX_LIST = 20;

/** Monday 00:00 UTC of the week containing `at`. */
export function startOfUtcWeek(at: number): number {
  const date = new Date(at);
  const midnight = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const offset = (new Date(midnight).getUTCDay() + 6) % 7; // Monday = 0
  return midnight - offset * 86_400_000;
}

function one(sqlCount: { n: number }[]): number {
  return sqlCount[0]?.n ?? 0;
}

function emptyStatuses(): StatusCounts {
  return { requested: 0, downloading: 0, ready: 0, failed: 0, cancelled: 0, pending: 0, declined: 0 };
}

function toItem(row: RequestRow, names: Map<string, string>): AdminRequestItem {
  const cached = readCachedTitle(row.mediaType, row.tmdbId);
  const name = row.requestedBy ? (names.get(row.requestedBy) ?? null) : null;

  return {
    id: row.id,
    mediaType: row.mediaType,
    tmdbId: row.tmdbId,
    title: cached?.title ?? null,
    status: row.origin === "arr" && row.status === "requested" ? "inArr" : row.status,
    requestedBy: name ? (name.trim().split(/\s+/)[0] ?? null) : null,
    origin: row.origin,
    createdAt: row.createdAt,
    lastError: (row.lastError as RequestFailure | null) ?? null,
  };
}

function withNames(rows: RequestRow[]): AdminRequestItem[] {
  const ids = [...new Set(rows.map((row) => row.requestedBy).filter((id): id is string => id !== null))];
  const names = new Map<string, string>();
  if (ids.length > 0) {
    for (const row of getDb().select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, ids)).all()) {
      names.set(row.id, row.name);
    }
  }
  return rows.map((row) => toItem(row, names));
}

function bounded(limit: number | undefined, fallback: number): number {
  if (limit === undefined) return fallback;
  return Math.min(MAX_LIST, Math.max(1, Math.floor(limit)));
}

/** The newest `limit` requests, for the overview's preview. */
export function listRecentRequests(limit = 5): AdminRequestItem[] {
  return withNames(listRequestRowsPage({ limit: bounded(limit, 5), offset: 0 }));
}

/** The newest failed requests, for the attention block. */
export function listFailedRequests(limit = 3): AdminRequestItem[] {
  return withNames(listRequestRowsPage({ limit: bounded(limit, 3), offset: 0, status: "failed" }));
}

/** Account totals, as aggregates; the accounts page uses the same source. */
export function countAccounts(): AccountCounts {
  const db = getDb();
  const total = one(db.select({ n: count() }).from(user).all());
  const banned = one(db.select({ n: count() }).from(user).where(eq(user.banned, true)).all());
  // Same definition as the mutation path: an admin who can actually sign in.
  return { total, admins: countActiveAdmins(), banned };
}

/** Sessions that have not expired. A count only: no address, device or user. */
export function countActiveSessions(now: number = Date.now()): number {
  return one(
    getDb()
      .select({ n: count() })
      .from(session)
      .where(gt(session.expiresAt, new Date(now)))
      .all(),
  );
}

export function readOverview(now: number = Date.now()): Overview {
  const db = getDb();
  const weekStart = startOfUtcWeek(now);
  const windowStart = weekStart - (WEEK_COUNT - 1) * WEEK_MS;

  const total = one(db.select({ n: count() }).from(request).where(eq(request.origin, "asked")).all());
  // Bounded on both sides: "this week" is the last seven days up to `now`, and a
  // row dated in the future is not a request somebody has made yet.
  const thisWeek = one(
    db
      .select({ n: count() })
      .from(request)
      .where(
        and(
          eq(request.origin, "asked"),
          gte(request.createdAt, new Date(now - WEEK_MS)),
          lte(request.createdAt, new Date(now)),
        ),
      )
      .all(),
  );

  const statuses = emptyStatuses();
  for (const row of db
    .select({ status: request.status, n: count() })
    .from(request)
    .where(eq(request.origin, "asked"))
    .groupBy(request.status)
    .all()) {
    statuses[row.status] = row.n;
  }

  // One row per bucket and media type; the window bounds it to eight weeks, so
  // this is at most sixteen rows even on a busy instance. `windowStart` is epoch
  // ms while drizzle stores `createdAt` as seconds — hence the /1000 — and the
  // divisor is one week in seconds. Keeping the bucket in SQL is what makes this
  // an aggregate instead of eight full reads.
  const bucket = sql<number>`cast((${request.createdAt} - ${Math.floor(
    windowStart / 1000,
  )}) / 604800 as integer)`;
  const weekly = db
    .select({ bucket, mediaType: request.mediaType, n: count() })
    .from(request)
    .where(
      and(
        eq(request.origin, "asked"),
        gte(request.createdAt, new Date(windowStart)),
        lte(request.createdAt, new Date(now)),
      ),
    )
    .groupBy(bucket, request.mediaType)
    .all();

  const weeks: WeekBucket[] = Array.from({ length: WEEK_COUNT }, (_, index) => ({
    start: windowStart + index * WEEK_MS,
    movie: 0,
    tv: 0,
  }));
  for (const row of weekly) {
    const index = Math.max(0, Math.min(WEEK_COUNT - 1, Math.floor(Number(row.bucket))));
    const target = weeks[index];
    if (!target) continue;
    if (row.mediaType === "tv") target.tv += row.n;
    else target.movie += row.n;
  }

  const accounts = countAccounts();
  const activeSessions = countActiveSessions(now);

  return {
    total,
    thisWeek,
    statuses,
    weeks,
    accounts,
    activeSessions,
  };
}