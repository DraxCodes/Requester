import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { loadEnv } from "@/server/env";
import * as schema from "./schema";

/**
 * One SQLite connection per process, cached on globalThis so Next's dev-mode
 * module reloading does not leak file handles or reopen the WAL on every edit.
 *
 * WAL is on because the app reads on every request; `busy_timeout` is the
 * single-writer safety valve for a metadata refresh overlapping a page render.
 */

type Db = BetterSQLite3Database<typeof schema>;

type GlobalWithDb = typeof globalThis & {
  __requesterSqlite?: Database.Database;
  __requesterDb?: Db;
};

const globalForDb = globalThis as GlobalWithDb;

export function getSqlite(): Database.Database {
  if (globalForDb.__requesterSqlite) return globalForDb.__requesterSqlite;

  const path = loadEnv().databasePath;
  if (path !== ":memory:" && !path.startsWith("file:")) {
    mkdirSync(dirname(path), { recursive: true });
  }

  const sqlite = new Database(path);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  sqlite.pragma("synchronous = NORMAL");

  globalForDb.__requesterSqlite = sqlite;
  return sqlite;
}

export function getDb(): Db {
  if (globalForDb.__requesterDb) return globalForDb.__requesterDb;
  const db = drizzle(getSqlite(), { schema });
  globalForDb.__requesterDb = db;
  return db;
}

/** Closes the cached SQLite handle if one is open and clears the cache. */
export function closeDb(): void {
  const sqlite = globalForDb.__requesterSqlite;
  globalForDb.__requesterSqlite = undefined;
  globalForDb.__requesterDb = undefined;
  if (sqlite?.open) {
    sqlite.close();
  }
}

/** Test-only: drops the cached handle so a suite can point at a fresh file. */
export function resetDbCache() {
  closeDb();
}