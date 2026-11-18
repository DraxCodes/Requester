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