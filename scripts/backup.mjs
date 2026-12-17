import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { chmod, mkdir, readdir, rename, stat, unlink } from "node:fs/promises";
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

async function unlinkIfExists(path) {
  try {
    await unlink(path);
  } catch (error) {
    if (!error || error.code !== "ENOENT") throw error;
  }
}

if (!existsSync(databasePath)) {
  process.stderr.write(`[requester] no database at ${databasePath}; nothing to back up\n`);
  process.exit(1);
}

await mkdir(backupDir, { recursive: true, mode: 0o700 });

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const snapshot = join(backupDir, `requester-${stamp}.db`);
const target = `${snapshot}.gz`;
const tmpTarget = `${target}.tmp`;

try {
  const db = new Database(databasePath);
  try {
    db.pragma("busy_timeout = 5000");
    db.exec(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`);
  } catch (error) {
    // On Docker Desktop for Windows a bind-mounted database cannot be opened by a
    // second process while the app holds it: SQLite reports CANTOPEN, not BUSY.
    // The remedy is to stop the app for the dump, so say that instead of printing
    // a bare SQLite error the operator has to go and look up.
    if (error && error.code === "SQLITE_CANTOPEN") {
      process.stderr.write(
        [
          "[requester] cannot open the database while the app is running on this filesystem.",
          "",
          "  Docker Desktop on Windows/macOS locks a bind-mounted SQLite file against a",
          "  second process. Take the dump with the app stopped:",
          "",
          "    docker compose stop requester",
          "    docker compose run --rm --no-deps --entrypoint node requester scripts/backup.mjs",
          "    docker compose start requester",
          "",
          "  On a native Linux bind mount the plain `docker compose exec` form works.",
          "",
        ].join("\n"),
      );
      process.exit(1);
    }
    throw error;
  } finally {
    db.close();
  }

  await chmod(snapshot, 0o600);
  await pipeline(
    createReadStream(snapshot),
    createGzip({ level: 9 }),
    createWriteStream(tmpTarget, { mode: 0o600 }),
  );
  await chmod(tmpTarget, 0o600);
  await rename(tmpTarget, target);
} catch (error) {
  await unlinkIfExists(tmpTarget);
  throw error;
} finally {
  await unlinkIfExists(snapshot);
}

const files = (await readdir(backupDir))
  .filter((name) => name.endsWith(".db.gz"))
  .sort()
  .reverse();

for (const stale of files.slice(RETENTION)) {
  await unlink(join(backupDir, stale));
}

const { size } = await stat(target);
process.stdout.write(`[requester] backup written: ${target} (${Math.round(size / 1024)} KB)\n`);