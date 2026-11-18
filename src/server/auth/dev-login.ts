/**
 * Development auto sign-in.
 *
 * The dev server exists to watch a change arrive, not to exercise the auth flow.
 * Asking the operator to paste a rotating token and invent a password every time
 * an empty dev database appears is friction with no upside: the real flow stays
 * covered by tests and by `npm run capture`, which runs the production build.
 *
 * Three independent gates, deliberately. `NODE_ENV` is the image's own default
 * (`ENV NODE_ENV=production` in the Dockerfile), read at runtime; the opt-in
 * variable is set only in a gitignored `.env.development.local`, which compose
 * never loads — it passes `.env` alone; and the database must be an explicitly
 * configured one that is not the production file.
 *
 * That third gate is the one that is easy to miss. With `DATABASE_PATH` unset,
 * `env.ts` falls back to `./data/requester.db` outside production — which is
 * exactly the host file `compose.yaml` bind-mounts as the container's
 * `/data/requester.db`. Two variables and no path would otherwise mint a public
 * admin password into the real database, so the feature refuses rather than
 * trusting a comment in an example file.
 *
 * It is not a compiled-in guarantee: writing `NODE_ENV=development` and
 * `DEV_AUTO_LOGIN=1` into `.env` yourself would open this gate in the production
 * container, so `.env.example` says not to.
 */

import { realpathSync } from "node:fs";
import { resolve } from "node:path";

export const DEV_AUTO_LOGIN = "DEV_AUTO_LOGIN";

/**
 * The production database, by host path and by container path. The dev server
 * runs on the host, so the first is the real risk; the second is here because a
 * rule that only covers one deployment shape invites the other.
 */
const PRODUCTION_DATABASE_PATHS = [resolve("data/requester.db"), resolve("/data/requester.db")];

/**
 * A comparable form of a configured path: symlinks followed and 8.3 short names
 * expanded where the file exists, case-folded either way.
 *
 * `resolve()` alone is lexical, so `data/REQUES~1.DB` on Windows reached the
 * production file while comparing as a different string. `realpathSync` closes
 * that and the symlink shape. It throws for a path that does not exist yet — the
 * first dev run — and then the lexical form is all there is.
 *
 * This is a guard against an accident, not a sandbox: a hard link to the
 * production file is a different path with the same inode, and anyone who can
 * set `DATABASE_PATH` owns both files anyway.
 */
function canonicalPath(path: string): string {
  try {
    return realpathSync(path).toLowerCase();
  } catch {
    return resolve(path).toLowerCase();
  }
}

export const DEV_ACCOUNT = {
  name: "Dev Watcher",
  email: "dev@requester.local",
  /**
   * Fixed and obviously throwaway. Anyone able to reach the dev port gets an
   * admin session on a database with no real data — which is why that port is
   * for a trusted network and never for the internet.
   */
  password: "watch-the-builds-dev",
  role: "admin" as const,
};

/**
 * The environment shape these gates read. Deliberately a plain record rather
 * than `NodeJS.ProcessEnv`: `process.env` satisfies it, and so does a literal in
 * a test, with no cast on either side.
 */
export type DevEnv = Record<string, string | undefined>;

/**
 * True only when `DATABASE_PATH` is set and does not name the production file.
 * Exported so the refusal is testable on its own, and so a future dev surface
 * can reuse the same rule instead of restating it.
 */
export function devDatabaseIsIsolated(env: DevEnv = process.env): boolean {
  const configured = env.DATABASE_PATH?.trim();
  if (!configured) return false;

  const resolved = canonicalPath(configured);
  return !PRODUCTION_DATABASE_PATHS.some((production) => canonicalPath(production) === resolved);
}

export function devAutoLoginEnabled(env: DevEnv = process.env): boolean {
  return (
    env.NODE_ENV === "development" &&
    env[DEV_AUTO_LOGIN] === "1" &&
    devDatabaseIsIsolated(env)
  );
}

/**
 * What the dev server says about itself at startup, when the feature is on.
 *
 * Without this the boot banner still announces a setup token, which is an
 * instruction the operator must not follow: creating an admin takes the dev
 * account's place and leaves the sign-in route with nothing it can sign in as.
 *
 * The path it names is the configured one, not an example: the gate accepts any
 * database that is not the production file, so telling an operator to delete a
 * path they are not using would leave their dev admin in place.
 */
export function devAutoLoginNotice(env: DevEnv = process.env): string | null {
  if (!devAutoLoginEnabled(env)) return null;
  const databasePath = env.DATABASE_PATH?.trim() ?? "(unset)";
  return (
    `[requester] Dev auto sign-in is on: opening the app signs in as ${DEV_ACCOUNT.email}. ` +
    "For the real /setup flow, comment DEV_AUTO_LOGIN out of .env.development.local, " +
    `delete ${databasePath}, and restart.`
  );
}

/**
 * The refusal, said out loud. A silently ignored opt-in sends the operator back
 * to the setup screen they were trying to escape, with no clue that the variable
 * was read and rejected.
 */
export function devAutoLoginRefusal(env: DevEnv = process.env): string | null {
  const optIn = env[DEV_AUTO_LOGIN];
  // Both echoed values are operator-typed, and an environment variable can carry
  // a newline: flatten them the same way the sign-in route flattens its errors,
  // so a stray value cannot forge a second log line.
  const echo = (value: string | undefined) => String(value ?? "(unset)").replace(/[\r\n]+/g, " ");

  // Unset and "0" are both deliberate silences: the first is "not opted in", the
  // second is "switched off". Everything else that is not "1" is a typo worth
  // naming, because the alternative is a feature that appears not to exist.
  if (optIn === undefined || optIn.trim() === "" || optIn === "0") return null;

  if (optIn !== "1") {
    return `[requester] DEV_AUTO_LOGIN="${echo(optIn)}" is not a value this understands; set it to 1 to enable it.`;
  }

  if (env.NODE_ENV !== "development") {
    return `[requester] DEV_AUTO_LOGIN=1 ignored: NODE_ENV is ${echo(env.NODE_ENV)}, not development.`;
  }

  if (!devDatabaseIsIsolated(env)) {
    return (
      "[requester] DEV_AUTO_LOGIN ignored: set DATABASE_PATH to a file other than " +
      "data/requester.db (the production database). Falling back to /setup."
    );
  }

  return null;
}