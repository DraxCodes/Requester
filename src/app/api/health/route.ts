import { readSchemaStatus } from "@/server/db/schema-status";
import { loadEnv } from "@/server/env";

export const dynamic = "force-dynamic";

/**
 * Readiness probe.
 *
 * It answers one question: can this build serve from this database? `select 1`
 * used to stand in for that, and it lied during task 3 — a dev database created
 * before a migration answered 200 while every page rendered `no such table`.
 * Proving the file opens says nothing about the schema, so the query counts
 * applied migrations instead. A database with no migrations table at all is the
 * maximally-behind case, not an unreachable one.
 *
 * What it does not prove is that an applied migration's *contents* are what this
 * build expects: drizzle records a hash per row and this reads the count. Editing
 * a migration file in place after applying it is outside what the probe sees;
 * migrations are append-only here for that reason.
 *
 * The response deliberately does not carry the underlying error or the counts:
 * this endpoint is unauthenticated and reachable through the reverse proxy, and
 * a SQLITE_CANTOPEN message contains the on-disk database path. The detail goes
 * to the container log, where it is useful and not public.
 *
 * "Behind" is the failure; more migrations than this build expects is not. That
 * is the rollback shape — an older image against a newer database — and additive
 * migrations do not stop it serving.
 */
function notCurrent(applied: number, expected: number) {
  process.stderr.write(
    `[requester] health check failed: ${applied} of ${expected} migrations applied; run \`npm run db:migrate\`.\n`,
  );
  return Response.json(
    { ok: false, error: "database schema is not current" },
    { status: 503, headers: { "cache-control": "no-store" } },
  );
}

export function GET() {
  let env: ReturnType<typeof loadEnv>;
  try {
    env = loadEnv();
  } catch (error) {
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
    process.stderr.write(`[requester] health check failed (configuration): ${message}\n`);
    return Response.json(
      { ok: false, error: "server configuration error" },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }

  try {
    const schema = readSchemaStatus();
    if (!schema.current) return notCurrent(schema.applied, schema.expected);

    return Response.json(
      { ok: true, version: env.appVersion },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
    process.stderr.write(`[requester] health check failed: ${message}\n`);
    return Response.json(
      { ok: false, error: "database unreachable" },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}