import { sql } from "drizzle-orm";
import { getDb } from "@/server/db";
import { EXPECTED_MIGRATION_COUNT } from "./migrations";

/**
 * The one query the readiness probe and the settings About block share.
 *
 * Kept apart from `migrations.ts` because that module is mocked wholesale by
 * `tests/health.test.ts` to vary the expected count; the count logic itself
 * must still be the real one under that mock. A database with no migrations
 * table is the maximally-behind case, not an unreachable one.
 */

export type SchemaStatus = {
  applied: number;
  expected: number;
  /** True from `EXPECTED_MIGRATION_COUNT` upward: the rollback shape still serves. */
  current: boolean;
};

export function readSchemaStatus(): SchemaStatus {
  const db = getDb();
  const table = db.all<{ name: string }>(
    sql`select name from sqlite_master where type = 'table' and name = '__drizzle_migrations'`,
  );

  if (table.length === 0) {
    return { applied: 0, expected: EXPECTED_MIGRATION_COUNT, current: false };
  }

  const rows = db.all<{ count: number }>(sql`select count(*) as count from __drizzle_migrations`);
  const applied = Number(rows[0]?.count ?? 0);
  return { applied, expected: EXPECTED_MIGRATION_COUNT, current: applied >= EXPECTED_MIGRATION_COUNT };
}