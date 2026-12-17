import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/**
 * Lane 7 owns this file.
 *
 * A media server is not an arr. Plex and Jellyfin answer "what do I already
 * own"; Radarr and Sonarr answer "what am I managing". They share an address
 * shape and an encrypted secret, and nothing else — which is why this is a
 * second table rather than two more nullable columns on `integration`.
 */
export const mediaServer = sqliteTable(
  "media_server",
  {
    id: text("id").primaryKey(),
    kind: text("kind", { enum: ["plex", "jellyfin"] }).notNull(),
    label: text("label").notNull(),
    baseUrl: text("base_url").notNull(),
    secretEnc: text("secret_enc").notNull(),
    /** Only a successful full snapshot writes this. */
    lastSyncedAt: integer("last_synced_at", { mode: "timestamp" }),
    /** An enum id (`unreachable`, `refused`, `rejected`, `notfound`), never a body. */
    lastSyncError: text("last_sync_error"),
    /**
     * The last successful playback-history sweep. Separate from `lastSyncedAt`
     * because the title inventory can be fresh while Plex refuses history.
     */
    historySyncedAt: integer("history_synced_at", { mode: "timestamp" }),
    /** Why the last history sweep failed, as an enum id. */
    historyError: text("history_error"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [uniqueIndex("media_server_kind_unique").on(table.kind)],
);

/**
 * One episode the media server has.
 *
 * Keyed by the series' TMDB id rather than by the parent's `source_item_id`:
 * identity in this app is `(mediaType, tmdbId)`, and a row that points at a
 * title row would be orphaned the first time Plex re-keys the show. The
 * columns are what a status needs — season, episode, and the run that saw it.
 * `source_item_id` is the episode's own Plex ratingKey, kept for a later lane.
 *
 * Only shows Plex recognised as a TMDB title get rows. A show with no rows is
 * "not indexed", which is rendered as no claim at all, never as "all missing".
 */
export const libraryEpisode = sqliteTable(
  "library_episode",
  {
    id: text("id").primaryKey(),
    mediaServerId: text("media_server_id")
      .notNull()
      .references(() => mediaServer.id, { onDelete: "cascade" }),
    showTmdbId: integer("show_tmdb_id").notNull(),
    sourceItemId: text("source_item_id").notNull(),
    seasonNumber: integer("season_number").notNull(),
    episodeNumber: integer("episode_number").notNull(),
    seenAt: integer("seen_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    uniqueIndex("library_episode_unique").on(
      table.mediaServerId,
      table.showTmdbId,
      table.seasonNumber,
      table.episodeNumber,
    ),
    index("library_episode_show_idx").on(table.showTmdbId, table.seasonNumber),
  ],
);

/**
 * One title the media server has, keyed the way the rest of the app keys a
 * title. A film and a series may share a TMDB id, so `media_type` is part of
 * the key and not a property of the id.
 *
 * `source_item_id` is the server's own id. The poster tag does not need it; the
 * episode lane uses it for nothing yet, and keeping it here means a later lane
 * can add children without re-reading the whole library.
 *
 * `seen_at` is the sync run, not the time the title was added to Plex. The
 * snapshot upserts with the run's start and then deletes anything older, which
 * is how a removed title loses its tag.
 */
export const libraryItem = sqliteTable(
  "library_item",
  {
    id: text("id").primaryKey(),
    mediaServerId: text("media_server_id")
      .notNull()
      .references(() => mediaServer.id, { onDelete: "cascade" }),
    sourceItemId: text("source_item_id").notNull(),
    mediaType: text("media_type", { enum: ["movie", "tv"] }).notNull(),
    tmdbId: integer("tmdb_id").notNull(),
    title: text("title").notNull(),
    year: integer("year"),
    /** Plex `leafCount` for a show; null for a film or when Plex omitted it. */
    episodeCount: integer("episode_count"),
    /**
     * Plex `addedAt`, the only "when did this arrive" timestamp the server
     * reports. Null when Plex omitted it; never a zero-date stand-in.
     *
     * `seen_at` is the sync run and must not be reused for this: a library
     * synced today would otherwise claim every title arrived today.
     */
    addedAt: integer("added_at", { mode: "timestamp" }),
    seenAt: integer("seen_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    uniqueIndex("library_item_source_title_unique").on(
      table.mediaServerId,
      table.mediaType,
      table.tmdbId,
    ),
    index("library_item_title_idx").on(table.mediaType, table.tmdbId),
    index("library_item_added_idx").on(table.addedAt),
    index("library_item_type_added_idx").on(table.mediaType, table.addedAt),
  ],
);