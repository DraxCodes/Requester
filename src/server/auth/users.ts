import { and, asc, count, eq, gt, inArray, ne } from "drizzle-orm";
import { getAuth } from "@/server/auth";
import { passwordProblem } from "@/server/auth/passwords";
import { getDb } from "@/server/db";
import { request, session, user } from "@/server/db/schema";

/**
 * Account administration, behind the auth seam.
 *
 * The panel creates (as user or admin), changes a role, bans and unbans, resets
 * passwords, changes the signed-in admin's own password, revokes sessions, and
 * deletes accounts. Two rules are ours, not Better Auth's: you cannot demote,
 * ban or delete yourself, and an admin cannot demote, ban or delete the last
 * remaining admin. They are enforced here, in the one function that writes each
 * change, and the UI merely declines to offer what the server would refuse.
 *
 * User mutations go through `getAuth().api`. Direct writes to `session` are
 * used only when revoking devices (so self-revocation can keep the current
 * session and report the exact count removed; `cookieCache` is disabled, so
 * deletion lands immediately). Deleting an account also clears `request.requestedBy`
 * and `request.decidedBy` so historical requests remain intact without dangling
 * user ids.
 */

export type Actor = { id: string; role: "admin" | "user" };

export type UserSummary = {
  id: string;
  name: string;
  email: string;
  role: "admin" | "user";
  banned: boolean;
};

export type UserFailure = {
  ok: false;
  error: string;
  field?: "name" | "email" | "password" | "role";
};

export type UserMutationResult = { ok: true; user: UserSummary } | UserFailure;

/**
 * The slice of the admin plugin this module uses. Narrow on purpose: tests pass
 * a stub, and nothing here can reach an endpoint it did not name.
 */
export type UserAdminApi = {
  createUser(input: { body: Record<string, unknown>; headers: Headers }): Promise<unknown>;
  setRole(input: { body: { userId: string; role: string }; headers: Headers }): Promise<unknown>;
  banUser(input: { body: { userId: string }; headers: Headers }): Promise<unknown>;
  unbanUser(input: { body: { userId: string }; headers: Headers }): Promise<unknown>;
  setUserPassword(input: { body: { userId: string; newPassword: string }; headers: Headers }): Promise<unknown>;
  changePassword(input: {
    body: { currentPassword: string; newPassword: string; revokeOtherSessions?: boolean };
    headers: Headers;
  }): Promise<unknown>;
  removeUser(input: { body: { userId: string }; headers: Headers }): Promise<unknown>;
  getSession?(input: { headers: Headers }): Promise<{ session?: { id?: string } | null } | null>;
};

export type UserDeps = {
  /** Defaults to the real plugin. Tests pass a recorder. */
  api?: UserAdminApi;
  headers: Headers;
  /** Current session id, used when revoking the actor's own other devices. */
  currentSessionId?: string | null;
};

function defaultApi(): UserAdminApi {
  return getAuth().api as unknown as UserAdminApi;
}

function asRole(value: unknown): "admin" | "user" {
  return value === "admin" ? "admin" : "user";
}

function toSummary(row: typeof user.$inferSelect): UserSummary {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: asRole(row.role),
    banned: row.banned,
  };
}

export function listUsers(): UserSummary[] {
  return getDb()
    .select()
    .from(user)
    .all()
    .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime() || left.id.localeCompare(right.id))
    .map(toSummary);
}

/**
 * One page of the roster, oldest first — the same order `listUsers` renders, so
 * the first admin stays on page one. The last-admin rule is *not* computed from
 * this slice; see `lastAdminReasonFromCount`.
 */
export function listUsersPage({ limit, offset }: { limit: number; offset: number }): UserSummary[] {
  return getDb()
    .select()
    .from(user)
    .orderBy(asc(user.createdAt), asc(user.id))
    .limit(limit)
    .offset(offset)
    .all()
    .map(toSummary);
}

/** Admins who can actually sign in: banned accounts are not counted. */
export function countActiveAdmins(): number {
  return (
    getDb()
      .select({ n: count() })
      .from(user)
      .where(and(eq(user.role, "admin"), eq(user.banned, false)))
      .all()[0]?.n ?? 0
  );
}

/** Active (unexpired) session counts keyed by user id, in one bounded query. */
export function countActiveSessionsByUser(
  userIds: readonly string[],
  now: number = Date.now(),
): Map<string, number> {
  const counts = new Map<string, number>();
  if (userIds.length === 0) return counts;

  const rows = getDb()
    .select({ userId: session.userId, n: count() })
    .from(session)
    .where(and(inArray(session.userId, [...userIds]), gt(session.expiresAt, new Date(now))))
    .groupBy(session.userId)
    .all();

  for (const row of rows) counts.set(row.userId, row.n);
  return counts;
}

function findUser(userId: string): UserSummary | null {
  const row = getDb().select().from(user).where(eq(user.id, userId)).get();
  return row ? toSummary(row) : null;
}

export const LAST_ADMIN_MESSAGE = "The last admin can’t be demoted or banned.";
export const LAST_ADMIN_DELETE_MESSAGE = "The last admin can’t be deleted.";

/**
 * Why a row's controls are withheld, or null when they may be changed.
 *
 * One owner for both the sentence and the count: the page renders this string
 * and the mutations refuse on it, so a hint can never disagree with what the
 * server would do. A banned admin is never "the last admin" — demoting or
 * banning them again cannot reduce the number of admins who can still sign in.
 */
export function lastAdminReason(
  target: UserSummary,
  all: readonly UserSummary[],
): string | null {
  const activeAdmins = all.filter((row) => row.role === "admin" && !row.banned).length;
  return lastAdminReasonFromCount(target, activeAdmins);
}

/**
 * The same sentence, from a count instead of the whole roster.
 *
 * A paginated page cannot pass every row to `lastAdminReason`, and the page must
 * not invent its own version of the rule. One helper owns the sentence for both
 * callers, so the hint and the mutation cannot drift.
 */
export function lastAdminReasonFromCount(
  target: UserSummary,
  activeAdmins: number,
): string | null {
  if (target.role !== "admin" || target.banned) return null;
  return activeAdmins <= 1 ? LAST_ADMIN_MESSAGE : null;
}

function emailTaken(email: string): boolean {
  const row = getDb().select({ id: user.id }).from(user).where(eq(user.email, email.toLowerCase())).get();
  return row !== undefined;
}

/**
 * One in-process queue for check-then-write.
 *
 * Better Auth's plugin writes through its own adapter, so the count and the
 * update cannot share a SQL transaction without writing the table by hand —
 * which is the thing this module refuses to do. One process owns the database;
 * serializing the mutations here closes the interleaving the council named,
 * including two concurrent demotions of the two remaining admins.
 */
let tail: Promise<unknown> = Promise.resolve();

function serialized<T>(work: () => Promise<T>): Promise<T> {
  const run = tail.then(work, work);
  tail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export const NOT_ADMIN_MESSAGE = "Only an admin can manage accounts.";

function apiFailure(action: string, error: unknown): UserFailure {
  const status = (error as { status?: unknown })?.status;
  process.stderr.write(`[requester] ${action} failed${typeof status === "number" ? ` (${status})` : ""}.\n`);

  const detail = [
    (error as { body?: { message?: unknown } })?.body?.message,
    error instanceof Error ? error.message : undefined,
  ]
    .filter((value): value is string => typeof value === "string")
    .join(" ");

  if (/already exists|unique/i.test(detail)) {
    return { ok: false, error: "An account with that email already exists.", field: "email" };
  }
  return { ok: false, error: "Could not save the account change. Check the container logs." };
}

function validEmail(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export async function createAccount(
  actor: Actor,
  input: { name: string; email: string; password: string; role?: "admin" | "user" },
  deps: UserDeps,
): Promise<UserMutationResult> {
  if (actor.role !== "admin") return { ok: false, error: NOT_ADMIN_MESSAGE };

  const rawRole = input.role ?? "user";
  if (rawRole !== "admin" && rawRole !== "user") {
    return { ok: false, error: "Choose either admin or user.", field: "role" };
  }
  const role: "admin" | "user" = rawRole;

  const name = input.name.trim();
  if (!name) return { ok: false, error: "Enter a name.", field: "name" };
  if (name.length > 80) return { ok: false, error: "Keep the name under 80 characters.", field: "name" };

  const email = input.email.trim().toLowerCase();
  if (!validEmail(email)) return { ok: false, error: "Enter a complete email address.", field: "email" };
  if (emailTaken(email)) {
    return { ok: false, error: "An account with that email already exists.", field: "email" };
  }

  // Better Auth enforces a minimum only on sign-up and password change, not on
  // admin create, so the same rule the bootstrap uses lives here too.
  const problem = passwordProblem(input.password);
  if (problem) return { ok: false, error: problem, field: "password" };

  return serialized(async () => {
    try {
      const api = deps.api ?? defaultApi();
      await api.createUser({
        body: { name, email, password: input.password, role },
        headers: deps.headers,
      });
    } catch (error) {
      return apiFailure("create account", error);
    }

    const created = getDb().select().from(user).where(eq(user.email, email)).get();
    if (!created) return { ok: false, error: "The account was created but could not be read back." };
    return { ok: true, user: toSummary(created) };
  });
}

export async function changeRole(
  actor: Actor,
  userId: string,
  role: "admin" | "user",
  deps: UserDeps,
): Promise<UserMutationResult> {
  if (actor.role !== "admin") return { ok: false, error: NOT_ADMIN_MESSAGE };

  return serialized(async () => {
    const target = findUser(userId);
    if (!target) return { ok: false, error: "That account no longer exists." };
    if (target.id === actor.id) return { ok: false, error: "You can't change your own role." };
    if (target.role === role) return { ok: true, user: target };

    // Re-read inside the queue: the count a page rendered may already be stale.
    if (role === "user" && lastAdminReasonFromCount(target, countActiveAdmins())) {
      return { ok: false, error: LAST_ADMIN_MESSAGE };
    }

    try {
      const api = deps.api ?? defaultApi();
      await api.setRole({ body: { userId, role }, headers: deps.headers });
    } catch (error) {
      return apiFailure("change role", error);
    }

    const updated = findUser(userId);
    return updated ? { ok: true, user: updated } : { ok: false, error: "The role was saved but could not be read back." };
  });
}

export async function setBanned(
  actor: Actor,
  userId: string,
  banned: boolean,
  deps: UserDeps,
): Promise<UserMutationResult> {
  if (actor.role !== "admin") return { ok: false, error: NOT_ADMIN_MESSAGE };

  return serialized(async () => {
    const target = findUser(userId);
    if (!target) return { ok: false, error: "That account no longer exists." };
    if (target.id === actor.id) return { ok: false, error: "You can't ban yourself." };
    if (target.banned === banned) return { ok: true, user: target };

    if (banned && lastAdminReasonFromCount(target, countActiveAdmins())) {
      return { ok: false, error: LAST_ADMIN_MESSAGE };
    }

    try {
      const api = deps.api ?? defaultApi();
      // No expiry: a ban from this panel is indefinite until an admin unbans.
      if (banned) await api.banUser({ body: { userId }, headers: deps.headers });
      else await api.unbanUser({ body: { userId }, headers: deps.headers });
    } catch (error) {
      return apiFailure(banned ? "ban account" : "unban account", error);
    }

    const updated = findUser(userId);
    return updated ? { ok: true, user: updated } : { ok: false, error: "The change was saved but could not be read back." };
  });
}

export async function resetUserPassword(
  actor: Actor,
  userId: string,
  newPassword: string,
  deps: UserDeps,
): Promise<UserMutationResult> {
  if (actor.role !== "admin") return { ok: false, error: NOT_ADMIN_MESSAGE };

  const problem = passwordProblem(newPassword);
  if (problem) return { ok: false, error: problem, field: "password" };

  return serialized(async () => {
    const target = findUser(userId);
    if (!target) return { ok: false, error: "That account no longer exists." };
    if (target.id === actor.id) return { ok: false, error: "You can't reset your own password here." };

    try {
      const api = deps.api ?? defaultApi();
      await api.setUserPassword({ body: { userId, newPassword }, headers: deps.headers });
    } catch (error) {
      return apiFailure("reset password", error);
    }

    return { ok: true, user: target };
  });
}

export async function changeOwnPassword(
  actor: Actor,
  input: { currentPassword: string; newPassword: string },
  deps: UserDeps,
): Promise<UserMutationResult> {
  if (!input.currentPassword) {
    return { ok: false, error: "Enter your current password.", field: "password" };
  }

  const problem = passwordProblem(input.newPassword);
  if (problem) return { ok: false, error: problem, field: "password" };

  if (input.currentPassword === input.newPassword) {
    return {
      ok: false,
      error: "Choose a password different from your current one.",
      field: "password",
    };
  }

  return serialized(async () => {
    const target = findUser(actor.id);
    if (!target) return { ok: false, error: "That account no longer exists." };

    try {
      const api = deps.api ?? defaultApi();
      await api.changePassword({
        body: {
          currentPassword: input.currentPassword,
          newPassword: input.newPassword,
          revokeOtherSessions: false,
        },
        headers: deps.headers,
      });
    } catch (error) {
      const detail = [
        (error as { body?: { message?: unknown } })?.body?.message,
        error instanceof Error ? error.message : undefined,
      ]
        .filter((value): value is string => typeof value === "string")
        .join(" ");
      if (/invalid password|incorrect|wrong password|mismatch/i.test(detail)) {
        return { ok: false, error: "Your current password wasn’t right.", field: "password" };
      }
      return apiFailure("change own password", error);
    }

    return { ok: true, user: target };
  });
}

export async function revokeUserSessions(
  actor: Actor,
  userId: string,
  deps: UserDeps,
): Promise<{ ok: true; user: UserSummary; revoked: number } | UserFailure> {
  if (actor.role !== "admin") return { ok: false, error: NOT_ADMIN_MESSAGE };

  return serialized(async () => {
    const target = findUser(userId);
    if (!target) return { ok: false, error: "That account no longer exists." };

    if (target.id === actor.id) {
      let keepSessionId = deps.currentSessionId ?? null;
      if (keepSessionId === null) {
        const api = deps.api ?? defaultApi();
        const current = api.getSession ? await api.getSession({ headers: deps.headers }).catch(() => null) : null;
        keepSessionId = current?.session?.id ?? null;
      }
      if (!keepSessionId) {
        return { ok: false, error: "Could not identify your current session." };
      }

      const result = getDb()
        .delete(session)
        .where(and(eq(session.userId, userId), ne(session.id, keepSessionId)))
        .run();
      return { ok: true, user: target, revoked: result.changes };
    }

    const result = getDb().delete(session).where(eq(session.userId, userId)).run();
    return { ok: true, user: target, revoked: result.changes };
  });
}

export async function deleteAccount(
  actor: Actor,
  userId: string,
  deps: UserDeps,
): Promise<UserMutationResult> {
  if (actor.role !== "admin") return { ok: false, error: NOT_ADMIN_MESSAGE };

  return serialized(async () => {
    const target = findUser(userId);
    if (!target) return { ok: false, error: "That account no longer exists." };
    if (target.id === actor.id) return { ok: false, error: "You can't delete your own account." };

    if (lastAdminReasonFromCount(target, countActiveAdmins())) {
      return { ok: false, error: LAST_ADMIN_DELETE_MESSAGE };
    }

    try {
      const api = deps.api ?? defaultApi();
      await api.removeUser({ body: { userId }, headers: deps.headers });
    } catch (error) {
      return apiFailure("delete account", error);
    }

    getDb().transaction((tx) => {
      tx.delete(session).where(eq(session.userId, userId)).run();
      tx.update(request).set({ requestedBy: null }).where(eq(request.requestedBy, userId)).run();
      tx.update(request).set({ decidedBy: null }).where(eq(request.decidedBy, userId)).run();
    });

    return { ok: true, user: target };
  });
}