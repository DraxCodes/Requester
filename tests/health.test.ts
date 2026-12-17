import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetEnvCache } from "@/server/env";

/**
 * The readiness probe is unauthenticated and reachable through the reverse
 * proxy, so what it does on failure is a security property, not a detail: a
 * SQLITE_CANTOPEN message carries the on-disk database path. These tests pin the
 * generic body and prove the detail still goes somewhere an operator can read.
 */

/** What the test database has actually applied: the journal, not a literal. */
const APPLIED = (
  JSON.parse(readFileSync(join(process.cwd(), "drizzle", "meta", "_journal.json"), "utf8")) as {
    entries: unknown[];
  }
).entries.length;

const state = vi.hoisted(() => ({ failure: false, expected: 2, emptySchema: false }));

/**
 * A getter, not a value: the route reads the constant inside `GET`, so a test
 * can raise the bar per case without re-importing the module.
 */
vi.mock("@/server/db/migrations", () => ({
  get EXPECTED_MIGRATION_COUNT() {
    return state.expected;
  },
}));

vi.mock("@/server/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db")>();
  return {
    ...actual,
    getDb: () => {
      if (state.failure) {
        throw new Error("SQLITE_CANTOPEN: unable to open database file /data/requester.db");
      }
      // A database that opened but has no migrations table: the query for
      // `__drizzle_migrations` in `sqlite_master` finds nothing.
      if (state.emptySchema) return { all: () => [] } as unknown as ReturnType<typeof actual.getDb>;
      return actual.getDb();
    },
  };
});

const { GET } = await import("@/app/api/health/route");

let stderr: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  state.failure = false;
  state.expected = 2;
  state.emptySchema = false;
  stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
});

afterEach(() => {
  stderr.mockRestore();
});

describe("health probe", () => {
  it("reports ready when the database answers", async () => {
    const response = GET();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toMatchObject({ ok: true });
  });

  /**
   * The probe is public. The update row is admin-only, so the release posture
   * must not appear here — not even a boolean.
   */
  it("keeps the public body to ok and version", async () => {
    const body = (await GET().json()) as Record<string, unknown>;

    expect(Object.keys(body).sort()).toEqual(["ok", "version"]);
  });

  it("returns a generic body when the database is unreachable", async () => {
    state.failure = true;

    const response = GET();
    const body = (await response.json()) as { ok: boolean; error: string };
    const serialised = JSON.stringify(body);

    expect(response.status).toBe(503);
    expect(body.ok).toBe(false);
    expect(body.error).toBe("database unreachable");
    expect(serialised).not.toContain("/data");
    expect(serialised).not.toContain("SQLITE_CANTOPEN");
  });

  it("still writes the real error to the container log", () => {
    state.failure = true;

    GET();

    // `stderr.write` is overloaded, so the spy's argument list widens to `any[]`.
    const calls = stderr.mock.calls as unknown[][];
    const written = calls.map((call) => String(call[0])).join("");
    expect(written).toContain("health check failed");
    expect(written).toContain("SQLITE_CANTOPEN");
  });

  /**
   * `select 1` answered 200 for the whole of task 3 while every page served a
   * 500, because the schema was a migration behind. These pin the check that
   * closes that gap.
   */
  it("reports not-ready when the schema is a migration behind", async () => {
    state.expected = 99;

    const response = GET();
    const body = (await response.json()) as { ok: boolean; error: string };

    expect(response.status).toBe(503);
    expect(body.ok).toBe(false);
    expect(body.error).toBe("database schema is not current");
  });

  it("names the applied count in the log, so the operator knows what to run", () => {
    state.expected = 99;

    GET();

    const calls = stderr.mock.calls as unknown[][];
    const written = calls.map((call) => String(call[0])).join("");
    expect(written).toContain(`${APPLIED} of 99 migrations applied`);
    expect(written).toContain("npm run db:migrate");
  });

  it("stays ready when more migrations are applied than this build expects", async () => {
    // The rollback shape: an older image against a newer database.
    state.expected = 1;

    const response = GET();

    expect(response.status).toBe(200);
  });

  /**
   * A file that opens but has never been migrated is the most-behind database
   * there is, and it must not be reported as unreachable — that sends the
   * operator looking at volumes and permissions instead of `db:migrate`.
   */
  it("reports a schema that was never migrated as behind, not unreachable", async () => {
    state.emptySchema = true;

    const response = GET();
    const body = (await response.json()) as { ok: boolean; error: string };

    expect(response.status).toBe(503);
    expect(body.error).toBe("database schema is not current");

    const written = (stderr.mock.calls as unknown[][]).map((call) => String(call[0])).join("");
    expect(written).toContain("0 of 2 migrations applied");
  });

  it("distinguishes configuration errors from database unreachable", async () => {
    const env = process.env as Record<string, string | undefined>;
    const prevNodeEnv = env.NODE_ENV;
    const prevAuthSecret = env.BETTER_AUTH_SECRET;

    env.NODE_ENV = "production";
    delete env.BETTER_AUTH_SECRET;
    resetEnvCache();

    try {
      const response = GET();
      const body = (await response.json()) as { ok: boolean; error: string };

      expect(response.status).toBe(503);
      expect(body.ok).toBe(false);
      expect(body.error).toBe("server configuration error");
      expect(JSON.stringify(body)).not.toContain("BETTER_AUTH_SECRET");

      const written = (stderr.mock.calls as unknown[][]).map((call) => String(call[0])).join("");
      expect(written).toContain("configuration");
      expect(written).toContain("BETTER_AUTH_SECRET");
    } finally {
      if (prevNodeEnv === undefined) delete env.NODE_ENV;
      else env.NODE_ENV = prevNodeEnv;
      if (prevAuthSecret === undefined) delete env.BETTER_AUTH_SECRET;
      else env.BETTER_AUTH_SECRET = prevAuthSecret;
      resetEnvCache();
    }
  });
});