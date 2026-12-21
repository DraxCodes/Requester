import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { devDatabaseIsIsolated } from "../src/server/auth/dev-login";
import {
  clearDevCache,
  devDatabaseIsIsolated as devLiveDatabaseIsIsolated,
  startLive,
} from "../scripts/dev-live.mjs";

/**
 * `scripts/dev-live.mjs` applies migrations before starting the dev server, so
 * its path guard is the thing standing between a mistyped `DATABASE_PATH` and a
 * migration run against the production file. The rule lives twice — once in the
 * app (where it gates auto sign-in) and once in the script (which cannot import
 * TypeScript) — so this table is what catches the two drifting apart. It pins
 * the shapes that are possible today; a new one belongs below.
 */
describe("dev-live database guard", () => {
  const cases: Array<string | undefined> = [
    "./data/dev/requester.db",
    "data/dev/requester.db",
    "./tmp/other-dev.db",
    "./data/requester.db",
    "data/requester.db",
    "./data/../data/requester.db",
    "/data/requester.db",
    "data/REQUES~1.DB",
    "  ",
    undefined,
  ];

  it.each(cases)("agrees with the app's rule for %s", (path) => {
    const env = { DATABASE_PATH: path };
    expect(devLiveDatabaseIsIsolated(env)).toBe(devDatabaseIsIsolated(env));
  });

  /**
   * The parity table above only proves the two rules match. A change that
   * weakens both identically would pass it, so the refusal is asserted on its
   * own terms too.
   */
  it.each(["./data/requester.db", "data/requester.db", "./data/../data/requester.db", "/data/requester.db"])(
    "refuses the production database: %s",
    (path) => {
      expect(devLiveDatabaseIsIsolated({ DATABASE_PATH: path })).toBe(false);
    },
  );

  it("refuses when the path is unset, rather than defaulting to the production file", () => {
    expect(devLiveDatabaseIsIsolated({})).toBe(false);
  });

  it("accepts a dev database", () => {
    expect(devLiveDatabaseIsIsolated({ DATABASE_PATH: "./data/dev/requester.db" })).toBe(true);
  });
});

/**
 * The order of start-up is the fix. A server that listens before the migration
 * has run serves the old schema, which is the failure this file exists to
 * prevent — so the ordering is asserted, not just the guard.
 */
describe("startLive", () => {
  const fakeServer = () => ({ kill: vi.fn(), on: vi.fn() });
  const DEV_ENV = { DATABASE_PATH: "./data/dev/requester.db" };
  const stderrWrite = (spy: ReturnType<typeof vi.spyOn>) =>
    (spy.mock.calls as unknown[][]).map((call) => String(call[0])).join("");

  it("migrates and clears stale .next/dev cache before the server starts listening", async () => {
    const order: string[] = [];
    const exit = vi.fn();

    await startLive({
      env: DEV_ENV,
      runMigration: async () => {
        order.push("migrate");
      },
      cleanCache: () => {
        order.push("clean");
      },
      spawnServer: () => {
        order.push("serve");
        return fakeServer();
      },
      exit,
    });

    expect(order).toEqual(["migrate", "clean", "serve"]);
    expect(exit).not.toHaveBeenCalled();
  });

  it("does not clear cache or start a server when the migration fails, and exits 1", async () => {
    const cleanCache = vi.fn();
    const spawnServer = vi.fn();
    const exit = vi.fn();
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    await startLive({
      env: DEV_ENV,
      runMigration: async () => {
        throw new Error("boom");
      },
      cleanCache,
      spawnServer,
      exit,
    });
    stderr.mockRestore();

    expect(cleanCache).not.toHaveBeenCalled();
    expect(spawnServer).not.toHaveBeenCalled();
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("neither migrates, clears cache, nor serves when the database path is not isolated", async () => {
    const runMigration = vi.fn();
    const cleanCache = vi.fn();
    const spawnServer = vi.fn();
    const exit = vi.fn();
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    await startLive({
      env: { DATABASE_PATH: "./data/requester.db" },
      runMigration,
      cleanCache,
      spawnServer,
      exit,
    });

    const written = stderrWrite(stderr);
    stderr.mockRestore();

    expect(runMigration).not.toHaveBeenCalled();
    expect(cleanCache).not.toHaveBeenCalled();
    expect(spawnServer).not.toHaveBeenCalled();
    expect(exit).toHaveBeenCalledWith(1);
    expect(written).toContain("Refusing to start the live dev view");
  });

  it("passes the server's exit code on, so a crash is not reported as success", async () => {
    const exit = vi.fn();
    let onExit: ((code?: number | null, signal?: NodeJS.Signals | null) => void) | undefined;

    await startLive({
      env: DEV_ENV,
      runMigration: async () => {},
      cleanCache: () => {},
      spawnServer: () => ({
        kill: vi.fn(),
        on: (event: string, callback: (code?: number | null, signal?: NodeJS.Signals | null) => void) => {
          if (event === "exit") onExit = callback;
        },
      }),
      exit,
    });
    onExit?.(3);

    expect(exit).toHaveBeenCalledWith(3);
  });

  it("maps signal exits to 128 + signal and detaches signal listeners on exit", async () => {
    const exit = vi.fn();
    const beforeSigTerm = process.listenerCount("SIGTERM");
    const beforeSigInt = process.listenerCount("SIGINT");
    let onExit: ((code?: number | null, signal?: NodeJS.Signals | null) => void) | undefined;

    await startLive({
      env: DEV_ENV,
      runMigration: async () => {},
      cleanCache: () => {},
      spawnServer: () => ({
        kill: vi.fn(),
        on: (event: string, callback: (code?: number | null, signal?: NodeJS.Signals | null) => void) => {
          if (event === "exit") onExit = callback;
        },
      }),
      exit,
    });

    expect(process.listenerCount("SIGTERM")).toBe(beforeSigTerm + 1);
    expect(process.listenerCount("SIGINT")).toBe(beforeSigInt + 1);

    onExit?.(null, "SIGTERM");

    expect(exit).toHaveBeenCalledWith(128 + (os.constants.signals.SIGTERM ?? 1));
    expect(process.listenerCount("SIGTERM")).toBe(beforeSigTerm);
    expect(process.listenerCount("SIGINT")).toBe(beforeSigInt);
  });

  it("clearDevCache removes stale .next/dev contents without failing when absent", () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), "requester-dev-cache-"));
    try {
      const devDir = path.join(tmp, ".next", "dev");
      const prodDir = path.join(tmp, ".next", "standalone");
      mkdirSync(devDir, { recursive: true });
      mkdirSync(prodDir, { recursive: true });
      writeFileSync(path.join(devDir, "stale.js"), "old");
      writeFileSync(path.join(prodDir, "server.js"), "prod");

      const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
      clearDevCache(devDir);
      // Second call when directory is already absent must be a silent no-op.
      clearDevCache(devDir);
      stdout.mockRestore();

      expect(existsSync(devDir)).toBe(false);
      expect(existsSync(path.join(prodDir, "server.js"))).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});