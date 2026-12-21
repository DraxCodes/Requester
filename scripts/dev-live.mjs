import { spawn } from "node:child_process";
import { existsSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import nextEnv from "@next/env";

const { loadEnvConfig } = nextEnv;

/**
 * `npm run dev:live`: the live view on :3001, migrated before it serves.
 *
 * The migration is the whole point of this file. The dev database outlives the
 * schema: it is created on the first run and never rebuilt, so the moment a task
 * adds a migration the home page queries a table that is not there and answers
 * 500. That is how the view was down for the whole of task 3 — `/api/health`
 * still said 200, because it only proved the file opened. The container has
 * always migrated before serving (`scripts/entrypoint.mjs`); this is the same
 * order of operations for the host-side dev server.
 *
 * `@next/env` is used rather than `node --env-file` on purpose. Next has its own
 * precedence ladder (`.env.development.local` > `.env.local` > `.env.development`
 * > `.env`) and the migration must see the same `DATABASE_PATH` the server will
 * open. Loading the files any other way risks migrating one database and serving
 * another. It is not a declared dependency: `next` pins `@next/env` to its own
 * version, so a separate entry here could drift out of step with the Next that
 * reads the same files.
 */

/**
 * The production database, by host path and by container path. This mirrors
 * `PRODUCTION_DATABASE_PATHS` in `src/server/auth/dev-login.ts`, which is the
 * authority. It cannot be imported here: that module is TypeScript inside the
 * app, this is the launcher that runs before Next. `tests/dev-live.test.ts`
 * compares the two rules across the path shapes that are possible today, so a
 * divergence in those is caught rather than quietly migrating the live
 * database. A new shape belongs in that test table.
 */
const PRODUCTION_DATABASE_PATHS = [resolve("data/requester.db"), resolve("/data/requester.db")];

/**
 * A comparable form of a path: symlinks followed and 8.3 short names expanded
 * where the file exists, case-folded either way. `resolve()` alone is lexical,
 * so `data/REQUES~1.DB` reached the production file on Windows while comparing
 * as a different string. It throws for a path that does not exist yet — the first
 * dev run — and the lexical form is all there is then.
 *
 * This is a guard against an accident, not a sandbox: a hard link to the
 * production file is a different path with the same inode.
 *
 * @param {string} path
 */
function canonicalPath(path) {
  try {
    return realpathSync(path).toLowerCase();
  } catch {
    return resolve(path).toLowerCase();
  }
}

/**
 * @param {Record<string, string | undefined>} env
 */
export function devDatabaseIsIsolated(env = process.env) {
  const configured = env.DATABASE_PATH?.trim();
  if (!configured) return false;

  const resolved = canonicalPath(configured);
  return !PRODUCTION_DATABASE_PATHS.some((production) => canonicalPath(production) === resolved);
}

function run(command, args) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { stdio: "inherit" });
    const onSigTerm = () => child.kill("SIGTERM");
    const onSigInt = () => child.kill("SIGINT");
    const detach = () => {
      process.off("SIGTERM", onSigTerm);
      process.off("SIGINT", onSigInt);
    };
    process.on("SIGTERM", onSigTerm);
    process.on("SIGINT", onSigInt);
    child.on("error", (error) => {
      detach();
      reject(error);
    });
    child.on("exit", (code, signal) => {
      detach();
      if (code === 0) resolvePromise();
      else {
        const detail = signal ? `signal ${signal}` : `code ${code}`;
        reject(new Error(`${command} ${args.join(" ")} exited with ${detail}`));
      }
    });
  });
}

const REFUSAL_MESSAGE =
  "[requester] Refusing to start the live dev view: DATABASE_PATH must be set to a file " +
  "other than data/requester.db (the production database). Copy .env.development.example " +
  "to .env.development.local and restart.\n";

/**
 * Clears Turbopack's `.next/dev` output before `next dev` starts.
 *
 * In Docker dev, `dev-next` persists `/app/.next` across image rebuilds. Stale
 * chunk manifests and HMR graph state from an older build cause Turbopack to
 * emit `{"type":"restart"}` on every `turbopack-subscribe` frame, trapping the
 * browser in a permanent reload loop. Removing only `.next/dev` leaves the
 * mount point itself and any production build output under `.next/` untouched.
 */
export function clearDevCache(dir = resolve(".next/dev")) {
  if (!existsSync(dir)) return;
  try {
    rmSync(dir, { recursive: true, force: true });
    process.stdout.write("[requester] cleared stale .next/dev cache\n");
  } catch (error) {
    process.stderr.write(
      `[requester] could not clear ${dir}: ${error instanceof Error ? error.message : error}\n`,
    );
  }
}

/**
 * The start-up sequence, with its side effects passed in so a test can assert
 * the order without spawning anything. The invariants worth pinning are:
 * - the database guard refuses before anything touches disk or migrates;
 * - a migration runs and succeeds *before* the server listens (reversing it
 *   serves an old schema);
 * - `.next/dev` is cleared *before* `next dev` starts so stale Turbopack chunks
 *   cannot trigger an infinite HMR restart loop.
 *
 * @param {{
 *   env?: Record<string, string | undefined>,
 *   runMigration?: () => Promise<void>,
 *   cleanCache?: () => void,
 *   spawnServer?: () => { kill: (signal: string) => void, on: (event: string, cb: (code?: number | null, signal?: NodeJS.Signals | null) => void) => void },
 *   exit?: (code: number) => void,
 * }} [options]
 */
export async function startLive({
  env = process.env,
  runMigration = () => run(process.execPath, ["scripts/migrate.mjs"]),
  cleanCache = () => clearDevCache(),
  spawnServer = startNextDev,
  exit = (code) => process.exit(code),
} = {}) {
  if (!devDatabaseIsIsolated(env)) {
    process.stderr.write(REFUSAL_MESSAGE);
    exit(1);
    return;
  }

  try {
    await runMigration();
  } catch (error) {
    process.stderr.write(
      `[requester] migration failed: ${error instanceof Error ? error.message : error}\n`,
    );
    exit(1);
    return;
  }

  cleanCache();

  const server = spawnServer();
  const onSigTerm = () => server.kill("SIGTERM");
  const onSigInt = () => server.kill("SIGINT");

  process.on("SIGTERM", onSigTerm);
  process.on("SIGINT", onSigInt);

  server.on("exit", (code, signal) => {
    process.off("SIGTERM", onSigTerm);
    process.off("SIGINT", onSigInt);
    exit(code ?? (signal ? 128 + (os.constants.signals[signal] ?? 1) : 1));
  });
}

function startNextDev() {
  // The bin shim in node_modules/.bin is a shell script on POSIX and a .cmd on
  // Windows; running Next's entry point with this Node avoids both, the same
  // reason entrypoint.mjs does not use a shell script.
  const nextBin = resolve("node_modules/next/dist/bin/next");
  const server = spawn(process.execPath, [nextBin, "dev", "-p", "3001", "-H", "0.0.0.0"], {
    stdio: "inherit",
  });
  server.on("error", (error) => {
    process.stderr.write(`[requester] could not start next dev: ${error.message}\n`);
    process.exit(1);
  });
  return server;
}

async function main() {
  // Same loader `next dev` will use, so DATABASE_PATH resolves to one file for
  // both the migration and the server.
  loadEnvConfig(process.cwd(), true);
  await startLive();
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  main().catch((error) => {
    process.stderr.write(`[requester] ${error instanceof Error ? error.message : error}\n`);
    process.exit(1);
  });
}