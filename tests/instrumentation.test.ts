import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { getSqlite, resetDbCache } from "@/server/db";
import { resetEnvCache } from "@/server/env";
import { onServerStart } from "@/instrumentation.node";

const env = process.env as Record<string, string | undefined>;
const originalEnv = { ...process.env };
const globalForShutdown = globalThis as typeof globalThis & {
  __requesterShutdownHookRegistered?: boolean;
};

afterEach(() => {
  for (const key of ["NODE_ENV", "BETTER_AUTH_SECRET", "ENCRYPTION_KEY", "BASE_URL"] as const) {
    if (originalEnv[key] === undefined) delete env[key];
    else env[key] = originalEnv[key];
  }
  resetEnvCache();
  globalForShutdown.__requesterShutdownHookRegistered = undefined;
  vi.restoreAllMocks();
});

describe("onServerStart", () => {
  it("throws on missing production secrets instead of swallowing as a DB error", async () => {
    env.NODE_ENV = "production";
    delete env.BETTER_AUTH_SECRET;
    resetEnvCache();

    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    await expect(onServerStart()).rejects.toThrow(/BETTER_AUTH_SECRET/);

    const written = (stderr.mock.calls as unknown[][]).map((call) => String(call[0])).join("");
    expect(written).toContain("Configuration error");
    expect(written).not.toContain("Could not prepare the database");
  });

  it("reports configuration errors separately in development", async () => {
    env.NODE_ENV = "development";
    env.BASE_URL = "not-a-valid-url";
    resetEnvCache();

    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    await expect(onServerStart()).resolves.toBeUndefined();

    const written = (stderr.mock.calls as unknown[][]).map((call) => String(call[0])).join("");
    expect(written).toContain("Configuration error");
    expect(written).not.toContain("Could not prepare the database");
  });

  it("registers a one-time SIGTERM/SIGINT hook that closes SQLite cleanly", async () => {
    env.NODE_ENV = "development";
    resetEnvCache();

    const sqlite = getSqlite();
    expect(sqlite.open).toBe(true);

    const beforeSigTerm = process.listeners("SIGTERM");
    const beforeSigInt = process.listeners("SIGINT");
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    await onServerStart();
    await onServerStart();

    const afterSigTerm = process.listeners("SIGTERM");
    const afterSigInt = process.listeners("SIGINT");
    const addedSigTerm = afterSigTerm.filter((fn) => !beforeSigTerm.includes(fn));
    const addedSigInt = afterSigInt.filter((fn) => !beforeSigInt.includes(fn));

    expect(addedSigTerm).toHaveLength(1);
    expect(addedSigInt).toHaveLength(1);

    // Invoke the registered handler directly so the test runner doesn't receive a real signal.
    const handler = addedSigTerm[0]!;
    handler("SIGTERM");

    expect(sqlite.open).toBe(false);
    expect(process.listeners("SIGTERM").filter((fn) => !beforeSigTerm.includes(fn))).toHaveLength(0);
    expect(process.listeners("SIGINT").filter((fn) => !beforeSigInt.includes(fn))).toHaveLength(0);

    stdout.mockRestore();
    resetDbCache();
  });
});
