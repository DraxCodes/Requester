/**
 * How many files in `drizzle/` this build needs applied before it can serve.
 *
 * The number is here, not derived at runtime, because the production image is
 * a standalone build: `drizzle/meta/_journal.json` is not in it. Keeping a
 * literal means a new migration needs one deliberate edit, and
 * `tests/migrations.test.ts` fails when that edit is forgotten — it counts the
 * journal on disk and compares.
 *
 * The health probe uses it to stop answering "ready" for a database that is a
 * migration behind. That is not hypothetical: the dev view served 500s on every
 * page while `/api/health` returned 200 for the whole of task 3, because the
 * probe only proved the file opened.
 */
export const EXPECTED_MIGRATION_COUNT = 10;