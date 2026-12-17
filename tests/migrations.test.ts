import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getSqlite } from "../src/server/db";
import { EXPECTED_MIGRATION_COUNT } from "../src/server/db/migrations";

/**
 * The health probe trusts `EXPECTED_MIGRATION_COUNT` to decide whether the
 * database is current, and the production image cannot read the journal at
 * runtime, so the number is a literal. This is the edit-forgetting guard: add a
 * migration without bumping it and the suite says so, before a deployment ships
 * a probe that calls a stale schema ready.
 */
describe("expected migration count", () => {
  it("matches the number of migrations generated into drizzle/", () => {
    const journal = JSON.parse(
      readFileSync(join(process.cwd(), "drizzle", "meta", "_journal.json"), "utf8"),
    ) as { entries: unknown[] };

    expect(
      EXPECTED_MIGRATION_COUNT,
      "a migration was added or removed: update EXPECTED_MIGRATION_COUNT in src/server/db/migrations.ts",
    ).toBe(journal.entries.length);
  });

  it("creates hot-path indexes idempotently in the migrated schema", () => {
    const indexMigrationSql = readFileSync(
      join(process.cwd(), "drizzle", "0010_eager_nitro.sql"),
      "utf8",
    );
    expect(indexMigrationSql).toContain("CREATE INDEX IF NOT EXISTS");

    const rows = getSqlite()
      .prepare("select name from sqlite_master where type = 'index'")
      .all() as Array<{ name: string }>;
    const names = new Set(rows.map((row) => row.name));

    for (const expectedIndex of [
      "library_item_added_idx",
      "library_item_type_added_idx",
      "request_status_created_idx",
      "request_created_idx",
      "session_user_idx",
      "session_expires_idx",
      "account_user_idx",
      "verification_identifier_idx",
    ]) {
      expect(names.has(expectedIndex), `missing index ${expectedIndex}`).toBe(true);
    }
  });
});