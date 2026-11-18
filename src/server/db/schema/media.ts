import { primaryKey, sqliteTable, text, integer } from "drizzle-orm/sqlite-core";

/**
 * Lane 1 (browse & discovery) owns this file.
 *
 * Cached TMDB payloads, so on-read fetching has somewhere to land and a page
 * render never blocks on a network call it has already made.
 */
export const mediaCache = sqliteTable(
  "media_cache",
  {
    tmdbId: integer("tmdb_id").notNull(),
    mediaType: text("media_type", { enum: ["movie", "tv"] }).notNull(),
    payload: text("payload").notNull(),
    fetchedAt: integer("fetched_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.tmdbId, table.mediaType] })],
);

/**
 * The ordered list the shelf is showing right now.
 *
 * `media_cache` answers "what do we know about this title"; it cannot answer
 * "which titles are on the shelf, in what order". One row holds that list and
 * the time it was fetched, so a restart renders the same wall and a stale list
 * survives a TMDB outage. The payload is only `{ tmdbId, mediaType }` pairs —
 * the title payloads stay in `media_cache`.
 */
export const shelf = sqliteTable("shelf", {
  id: text("id").primaryKey(),
  items: text("items").notNull(),
  fetchedAt: integer("fetched_at", { mode: "timestamp" }).notNull(),
});