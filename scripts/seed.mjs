import { mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { pathToFileURL } from "node:url";
import { DB_PATH } from "./verify-config.mjs";

/**
 * Puts the verify database into the state a brand-new install is in: the schema,
 * and nothing else.
 *
 * It deliberately does not write a setup-token row. The server rotates that token
 * on every boot (`ensureBootstrapToken`), so a seeded hash would be overwritten
 * before anything could use it. `capture.mjs` reads the token the server prints,
 * which is what an operator does with `docker compose logs` — so the run proves
 * the real banner rather than a fixture.
 */
export function seed({ dbPath = DB_PATH, migrationsFolder = join(process.cwd(), "drizzle") } = {}) {
  mkdirSync(dirname(dbPath), { recursive: true });

  for (const suffix of ["", "-wal", "-shm"]) {
    rmSync(`${dbPath}${suffix}`, { force: true });
  }

  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite), { migrationsFolder });

  const users = sqlite.prepare("select count(*) c from user").get();
  const tables = sqlite
    .prepare("select count(*) c from sqlite_master where type = 'table'")
    .get();

  sqlite.close();

  return { dbPath, users: users.c, tables: tables.c };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = seed();
  process.stdout.write(
    `[requester] verify database seeded: ${result.dbPath} (${result.tables} tables, ${result.users} users)\n`,
  );
}