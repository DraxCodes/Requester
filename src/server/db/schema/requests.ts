import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/**
 * Lane 2 (requests & integrations) owns this file.
 *
 * One row per title somebody asked for. It is the record of *intent*, not a
 * mirror of arr: the four words are written only from a definite answer arr
 * gave, and `arr_id` is the proof that one arrived. A row without an `arr_id`
 * is `failed` — never `requested` — because "requested" is a claim that
 * something out there is trying.
 *
 * The unique index is the idempotency guard: two taps, a retry and a refresh
 * can all race, and `onConflictDoNothing` leaves exactly one row.
 */
export const request = sqliteTable(
  "request",
  {
    id: text("id").primaryKey(),
    mediaType: text("media_type", { enum: ["movie", "tv"] }).notNull(),
    tmdbId: integer("tmdb_id").notNull(),
    /**
     * arr's own id. Written only from 201, from an adopted
     * `*ExistsValidator` 400, or from a lookup that found the title already in
     * the library. Null means no arr has confirmed anything.
     */
    arrId: integer("arr_id"),
    status: text("status", { enum: ["requested", "downloading", "ready", "failed"] })
      .notNull()
      .default("requested"),
    /**
     * When the word was last derived from arr — the *attempt* time, success or
     * failure. The TTL gate reads this and nothing else, so a dead arr is asked
     * at most once per TTL instead of once per render.
     */
    statusCheckedAt: integer("status_checked_at", { mode: "timestamp" }),
    /** The last refresh failed. Drives a muted line; it never changes the word. */
    statusStale: integer("status_stale", { mode: "boolean" }).notNull().default(false),
    /** An enum-like id (`unreachable`, `refused`, `rejected`, `unset`), never a body or a URL. */
    lastError: text("last_error"),
    /** The user who asked. `/requests` resolves the first name; no FK — the auth table is Better Auth's. */
    requestedBy: text("requested_by"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [uniqueIndex("request_title_unique").on(table.mediaType, table.tmdbId)],
);