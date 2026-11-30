import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { integration } from "./foundation";
import { mediaServer } from "./library";

/**
 * Lane 10 (media vault) owns this file.
 *
 * The vault is an inventory of what a media server holds and a pulse of what
 * the household has played. It adds no title of its own: every row points at
 * the identity lane 7 established, `(media_type, tmdb_id)`, so a title removed
 * from Plex loses its stats with it and a second server can add to the same
 * counts without a new shape.
 *
 * `library_genre` and `library_play` are per server. `arr_series` and
 * `arr_episode` are per Sonarr instance. Nothing here stores a Plex account, a
 * device, an address or a request body; the vault's copy says the same.
 */

/**
 * One genre tag on one library title, as the media server spells it.
 *
 * A separate table rather than a JSON column on `library_item`: the vault's
 * genre breakdown is a `group by`, and a JSON column would make the page load
 * every title to count a handful of words. `seen_at` is the snapshot stamp, so
 * a title that loses a tag loses its row on the next sweep.
 */
export const libraryGenre = sqliteTable(
  "library_genre",
  {
    id: text("id").primaryKey(),
    mediaServerId: text("media_server_id")
      .notNull()
      .references(() => mediaServer.id, { onDelete: "cascade" }),
    mediaType: text("media_type", { enum: ["movie", "tv"] }).notNull(),
    tmdbId: integer("tmdb_id").notNull(),
    genre: text("genre").notNull(),
    seenAt: integer("seen_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    uniqueIndex("library_genre_unique").on(
      table.mediaServerId,
      table.mediaType,
      table.tmdbId,
      table.genre,
    ),
    index("library_genre_count_idx").on(table.genre, table.mediaType),
  ],
);

/**
 * One playback event the media server recorded.
 *
 * Plex's `historyKey` is the stable identity; `source_key` is its last path
 * segment, so re-sweeping the same window upserts instead of duplicating.
 *
 * Deliberately absent: `accountID`, `deviceID`, a username and an address.
 * The page counts plays, not people. `viewed_at` is the play time Plex
 * reports; rows older than thirty days are deleted by the sweep.
 */
export const libraryPlay = sqliteTable(
  "library_play",
  {
    id: text("id").primaryKey(),
    mediaServerId: text("media_server_id")
      .notNull()
      .references(() => mediaServer.id, { onDelete: "cascade" }),
    sourceKey: text("source_key").notNull(),
    mediaType: text("media_type", { enum: ["movie", "tv"] }).notNull(),
    tmdbId: integer("tmdb_id").notNull(),
    viewedAt: integer("viewed_at", { mode: "timestamp" }).notNull(),
    seenAt: integer("seen_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    uniqueIndex("library_play_source_unique").on(table.mediaServerId, table.sourceKey),
    index("library_play_viewed_idx").on(table.viewedAt),
    index("library_play_title_idx").on(table.mediaServerId, table.mediaType, table.tmdbId),
  ],
);

/**
 * One Sonarr series, as the airing snapshot saw it.
 *
 * `tmdb_id` is the comparison key against `library_item`; a series Sonarr
 * cannot map to TMDB is still stored, but it can never answer "tracked" for a
 * Plex title. `status` is Sonarr's own four-value enum, kept as text so a new
 * value does not widen a migration.
 */
export const arrSeries = sqliteTable(
  "arr_series",
  {
    id: text("id").primaryKey(),
    integrationId: text("integration_id")
      .notNull()
      .references(() => integration.id, { onDelete: "cascade" }),
    tvdbId: integer("tvdb_id").notNull(),
    tmdbId: integer("tmdb_id"),
    title: text("title").notNull(),
    status: text("status"),
    year: integer("year"),
    network: text("network"),
    nextAiring: integer("next_airing", { mode: "timestamp" }),
    seenAt: integer("seen_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    uniqueIndex("arr_series_tvdb_unique").on(table.integrationId, table.tvdbId),
    index("arr_series_tmdb_idx").on(table.tmdbId),
  ],
);

/**
 * One upcoming episode in the calendar window.
 *
 * The window is fourteen days and is chosen by `syncSonarrLibrary`, not by the
 * page. An episode without a season, number or air date is skipped rather than
 * shown with a guessed date.
 */
export const arrEpisode = sqliteTable(
  "arr_episode",
  {
    id: text("id").primaryKey(),
    integrationId: text("integration_id")
      .notNull()
      .references(() => integration.id, { onDelete: "cascade" }),
    seriesTvdbId: integer("series_tvdb_id").notNull(),
    seriesTmdbId: integer("series_tmdb_id"),
    seriesTitle: text("series_title").notNull(),
    seasonNumber: integer("season_number").notNull(),
    episodeNumber: integer("episode_number").notNull(),
    title: text("title"),
    airDate: integer("air_date", { mode: "timestamp" }).notNull(),
    seenAt: integer("seen_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    uniqueIndex("arr_episode_unique").on(
      table.integrationId,
      table.seriesTvdbId,
      table.seasonNumber,
      table.episodeNumber,
    ),
    index("arr_episode_air_idx").on(table.airDate),
  ],
);