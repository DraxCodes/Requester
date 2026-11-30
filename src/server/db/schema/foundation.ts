import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Foundation tables. Lane 1 (browse) and lane 2 (requests) own their own schema
 * files; nothing here is theirs to edit.
 */

/**
 * A single row while the instance is unconfigured. Holds only a hash of the
 * setup token, so a database copy is not a way in. Deleted the moment the first
 * admin account exists.
 */
export const bootstrap = sqliteTable("bootstrap", {
  id: text("id").primaryKey(),
  tokenHash: text("token_hash").notNull(),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  attempts: integer("attempts").notNull().default(0),
});

/**
 * One row per Radarr or Sonarr instance. Rows rather than columns: a second
 * 4K instance is a new row, not a migration.
 */
export const integration = sqliteTable("integration", {
  id: text("id").primaryKey(),
  type: text("type", { enum: ["radarr", "sonarr"] }).notNull(),
  label: text("label").notNull(),
  baseUrl: text("base_url").notNull(),
  secretEnc: text("secret_enc").notNull(),
  qualityProfileId: integer("quality_profile_id"),
  rootFolder: text("root_folder"),
  /**
   * The last successful airing/library snapshot for Sonarr. Radarr leaves both
   * null until a lane needs its library too. The error is an enum id, never a
   * response body, a URL or a key.
   */
  librarySyncedAt: integer("library_synced_at", { mode: "timestamp" }),
  libraryError: text("library_error"),
  /**
   * The last attempt to refresh the cheap presence index (the title ids arr
   * manages, for poster cards and the proactive probe). Stamped on failure too,
   * so a dead arr is retried at most once per TTL instead of once per page view.
   */
  presenceCheckedAt: integer("presence_checked_at", { mode: "timestamp" }),
  /** Why the last presence refresh failed, as an enum id. Never a body or a URL. */
  presenceError: text("presence_error"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

/** Non-secret application settings, key/value. Secrets never land here. */
export const appSetting = sqliteTable("app_setting", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});