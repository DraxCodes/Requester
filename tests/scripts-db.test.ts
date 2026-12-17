import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";

const tempDirs: string[] = [];

function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), "requester-scripts-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("database maintenance scripts", () => {
  it("migrates and backs up a SQLite database without leaving temp files", () => {
    const dir = makeTempDir();
    const dbPath = join(dir, "requester.db");
    const backupDir = join(dir, "backups");

    execFileSync(process.execPath, ["scripts/migrate.mjs"], {
      env: { ...process.env, DATABASE_PATH: dbPath },
      stdio: "pipe",
    });

    const sqlite = new Database(dbPath, { readonly: true });
    const tables = sqlite
      .prepare("select name from sqlite_master where type = 'table'")
      .all() as Array<{ name: string }>;
    sqlite.close();
    expect(tables.some((row) => row.name === "__drizzle_migrations")).toBe(true);

    execFileSync(process.execPath, ["scripts/backup.mjs"], {
      env: { ...process.env, DATABASE_PATH: dbPath, BACKUP_DIR: backupDir },
      stdio: "pipe",
    });

    const files = readdirSync(backupDir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^requester-.*\.db\.gz$/);

    const gz = readdirSync(backupDir).map((name) => join(backupDir, name))[0]!;
    const raw = gunzipSync(readFileSync(gz));
    expect(raw.subarray(0, 15).toString("utf8")).toBe("SQLite format 3");
  });
});
