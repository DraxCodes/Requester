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

/**
 * One season's episodes, keyed by the title and the season.
 *
 * A separate table rather than a field on `media_cache`: that table's primary
 * key is `(tmdb_id, media_type)`, so it cannot hold one row per season without
 * a synthetic id or a payload that is rewritten every time a season is opened.
 * A season is its own cache entry with its own fetched-at, which is what lets a
 * stale season degrade to a note instead of a blank page.
 *
 * `media_type` is in the key because TMDB reuses ids across film and series.
 * Seasons only ever write `tv`, but a key that ignores the kind is a key this
 * table's neighbours would eventually disagree with.
 */
export const seasonCache = sqliteTable(
  "season_cache",
  {
    tmdbId: integer("tmdb_id").notNull(),
    mediaType: text("media_type", { enum: ["tv"] }).notNull(),
    seasonNumber: integer("season_number").notNull(),
    payload: text("payload").notNull(),
    fetchedAt: integer("fetched_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.tmdbId, table.mediaType, table.seasonNumber] })],
);