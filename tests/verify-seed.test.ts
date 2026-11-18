import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { seed, seedShelf } from "../scripts/seed.mjs";

/**
 * `npm run seed` is what every future perception score stands on: if it produces
 * anything other than a brand-new, migrated, user-less database, the capture run
 * is measuring a different app than the one being shipped.
 */
describe("verify seed", () => {
  it("creates a migrated database with no users", () => {
    const directory = mkdtempSync(join(tmpdir(), "requester-seed-"));
    const dbPath = join(directory, "requester.db");

    const result = seed({ dbPath });

    expect(result.users).toBe(0);
    expect(result.tables).toBeGreaterThanOrEqual(8);

    const sqlite = new Database(dbPath, { readonly: true });
    const tables = (
      sqlite.prepare("select name from sqlite_master where type = 'table' order by name").all() as Array<{
        name: string;
      }>
    ).map((row) => row.name);
    sqlite.close();

    for (const table of ["user", "session", "account", "bootstrap", "integration", "app_setting", "shelf"]) {
      expect(tables).toContain(table);
    }
  });

  it("seeds a poster wall for the capture without creating users", () => {
    const directory = mkdtempSync(join(tmpdir(), "requester-seed-"));
    const dbPath = join(directory, "requester.db");

    seed({ dbPath });
    const result = seedShelf({ dbPath });
    expect(result.titles).toBeGreaterThanOrEqual(12);

    const sqlite = new Database(dbPath, { readonly: true });
    const cached = sqlite.prepare("select count(*) c from media_cache").get() as { c: number };
    const shelves = sqlite.prepare("select count(*) c from shelf").get() as { c: number };
    const users = sqlite.prepare("select count(*) c from user").get() as { c: number };
    const first = sqlite.prepare("select payload from media_cache limit 1").get() as { payload: string };
    sqlite.close();

    expect(cached.c).toBe(result.titles);
    expect(shelves.c).toBe(1);
    expect(users.c).toBe(0);
    expect(JSON.parse(first.payload)).toMatchObject({ mediaType: "movie" });
  });

  it("is idempotent: re-seeding leaves no stale rows", () => {
    const directory = mkdtempSync(join(tmpdir(), "requester-seed-"));
    const dbPath = join(directory, "requester.db");

    seed({ dbPath });
    const second = seed({ dbPath });

    expect(second.users).toBe(0);

    const sqlite = new Database(dbPath, { readonly: true });
    const users = sqlite.prepare("select count(*) c from user").get() as { c: number };
    const bootstrap = sqlite.prepare("select count(*) c from bootstrap").get() as { c: number };
    sqlite.close();

    expect(users.c).toBe(0);
    expect(bootstrap.c).toBe(0);
  });
});