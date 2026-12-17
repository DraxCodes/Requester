import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

/**
 * Applies the generated migrations, then exits. Runs in the container entrypoint
 * before the server starts, so the app never serves a request against a schema
 * that does not exist yet.
 */
const databasePath = process.env.DATABASE_PATH ?? "./data/requester.db";

if (databasePath !== ":memory:") {
  mkdirSync(dirname(databasePath), { recursive: true });
}

const sqlite = new Database(databasePath);
try {
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");

  const db = drizzle(sqlite);
  migrate(db, { migrationsFolder: join(process.cwd(), "drizzle") });
} finally {
  sqlite.close();
}

process.stdout.write(`[requester] migrations applied to ${databasePath}\n`);