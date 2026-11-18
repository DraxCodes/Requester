import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The readiness probe is unauthenticated and reachable through the reverse
 * proxy, so what it does on failure is a security property, not a detail: a
 * SQLITE_CANTOPEN message carries the on-disk database path. These tests pin the
 * generic body and prove the detail still goes somewhere an operator can read.
 */

const state = vi.hoisted(() => ({ failure: false }));

vi.mock("@/server/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db")>();
  return {
    ...actual,
    getDb: () => {
      if (state.failure) {
        throw new Error("SQLITE_CANTOPEN: unable to open database file /data/requester.db");
      }
      return actual.getDb();
    },
  };
});

const { GET } = await import("@/app/api/health/route");

let stderr: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  state.failure = false;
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
});