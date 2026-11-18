import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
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
});