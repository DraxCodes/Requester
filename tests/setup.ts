import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

/**
 * Every test file gets its own database file and its own secrets, before any
 * application module is imported. Run once per file by Vitest's setupFiles.
 */
const directory = mkdtempSync(join(tmpdir(), "requester-test-"));

process.env.BASE_URL = "https://requester.test";
process.env.BETTER_AUTH_SECRET = "test-auth-secret-0123456789abcdef0123456789abcdef";
process.env.ENCRYPTION_KEY = "test-encryption-key-0123456789abcdef01234567";
process.env.DATABASE_PATH = join(directory, `requester-${randomUUID()}.db`);
process.env.APP_VERSION = "test";
Object.assign(process.env, { NODE_ENV: "test" });

const sqlite = new Database(process.env.DATABASE_PATH);
sqlite.pragma("journal_mode = WAL");
sqlite.pragma("foreign_keys = ON");
migrate(drizzle(sqlite), { migrationsFolder: join(process.cwd(), "drizzle") });
sqlite.close();