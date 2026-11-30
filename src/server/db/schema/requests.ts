import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { integration } from "./foundation";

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
    status: text("status", { enum: ["requested", "downloading", "ready", "failed", "cancelled"] })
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
    /**
     * Which seasons were asked for, as a JSON array, or null for the whole
     * series. Sonarr monitors per season, so "season 3 of a twelve-season show"
     * is a different request from "the show" and the row has to be able to say
     * which one it was.
     */
    seasonScope: text("season_scope"),
    /**
     * How the row came to exist. `asked` is a person tapping Ask for it; `arr`
     * is the proactive probe finding the title already in Radarr or Sonarr.
     * Only `arr` rows read "Already in Radarr" when arr has no file and no
     * queue row — an asked request keeps "On its way".
     */
    origin: text("origin", { enum: ["asked", "arr"] }).notNull().default("asked"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [uniqueIndex("request_title_unique").on(table.mediaType, table.tmdbId)],
);

/**
 * One title an arr already manages, keyed the way the rest of the app keys a
 * title.
 *
 * This is the poster card's read: a page asks once for every card on screen and
 * gets SQLite rows, never a socket. The index is a snapshot, refreshed in bulk
 * by `syncArrPresence` (one `/movie` or `/series` call per app per TTL), so a
 * title added to arr two minutes ago can be a page-view behind. The title page
 * does not rely on it: its own probe is precise.
 *
 * `arr_id` is kept for debugging and a later lane; the tag needs only presence.
 */
export const arrPresence = sqliteTable(
  "arr_presence",
  {
    id: text("id").primaryKey(),
    integrationId: text("integration_id")
      .notNull()
      .references(() => integration.id, { onDelete: "cascade" }),
    mediaType: text("media_type", { enum: ["movie", "tv"] }).notNull(),
    tmdbId: integer("tmdb_id").notNull(),
    arrId: integer("arr_id").notNull(),
    seenAt: integer("seen_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    uniqueIndex("arr_presence_title_unique").on(table.integrationId, table.mediaType, table.tmdbId),
    index("arr_presence_lookup_idx").on(table.mediaType, table.tmdbId),
  ],
);