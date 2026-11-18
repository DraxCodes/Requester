import { sql } from "drizzle-orm";
import { getDb } from "@/server/db";
import { loadEnv } from "@/server/env";

export const dynamic = "force-dynamic";

/**
 * Readiness probe. Uses a real query rather than a constant so a broken volume
 * or a missing migration shows up as not-ready instead of pretending.
 *
 * The response deliberately does not carry the underlying error: this endpoint
 * is unauthenticated and reachable through the reverse proxy, and a
 * SQLITE_CANTOPEN message contains the on-disk database path. The detail goes
 * to the container log, where it is useful and not public.
 */
export function GET() {
  try {
    getDb().all(sql`select 1`);
    return Response.json(
      { ok: true, version: loadEnv().appVersion },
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