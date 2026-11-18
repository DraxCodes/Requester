import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, readdir, stat, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createGzip } from "node:zlib";
import { pipeline } from "node:stream/promises";
import Database from "better-sqlite3";

/**
 * Nightly backup: VACUUM INTO a consistent snapshot, gzip it, prune old copies.
 *
 * VACUUM INTO is safe while the app is running and produces a single file with
 * no WAL sidecars, which is exactly what a restore wants.
 */

const RETENTION = 14;

const databasePath = process.env.DATABASE_PATH ?? "./data/requester.db";
const backupDir = process.env.BACKUP_DIR ?? join(dirname(databasePath), "backups");

if (!existsSync(databasePath)) {
  process.stderr.write(`[requester] no database at ${databasePath}; nothing to back up\n`);
  process.exit(1);
}

await mkdir(backupDir, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const snapshot = join(backupDir, `requester-${stamp}.db`);
const target = `${snapshot}.gz`;

const db = new Database(databasePath);
try {
  db.exec(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`);
} finally {
  db.close();
}

await pipeline(createReadStream(snapshot), createGzip({ level: 9 }), createWriteStream(target));
await unlink(snapshot);

const files = (await readdir(backupDir))
  .filter((name) => name.endsWith(".db.gz"))
  .sort()
  .reverse();

for (const stale of files.slice(RETENTION)) {
  await unlink(join(backupDir, stale));
}

const { size } = await stat(target);
process.stdout.write(`[requester] backup written: ${target} (${Math.round(size / 1024)} KB)\n`);