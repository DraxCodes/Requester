import { randomBytes, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { safeEqual, sha256 } from "@/server/crypto";
import { getDb } from "@/server/db";
import { account, bootstrap, user } from "@/server/db/schema";
import { loadEnv } from "@/server/env";
import { hashPassword, passwordProblem } from "./passwords";

/**
 * First-admin bootstrap.
 *
 * The instance starts with no users, which means one unauthenticated path must
 * exist on a host reachable from the internet. It is closed by construction:
 * the token is generated server-side, only its hash is stored, it is printed to
 * the container's stdout (visible to whoever runs the container — nobody else),
 * it rotates on every restart while unconfigured, it is compared in constant
 * time, and the row is deleted the moment an admin exists.
 */

const BOOTSTRAP_ID = "setup";
export const MAX_ATTEMPTS = 10;

function countUsers(): number {
  const rows = getDb().select({ n: sql<number>`count(*)` }).from(user).all();
  return rows[0]?.n ?? 0;
}

export function setupRequired(): boolean {
  return countUsers() === 0;
}

/**
 * Called once per server start. Rotates the token while the instance is
 * unconfigured and prints it; removes the row entirely once an admin exists.
 */
export function ensureBootstrapToken(): string | null {
  const db = getDb();

  if (!setupRequired()) {
    db.delete(bootstrap).where(eq(bootstrap.id, BOOTSTRAP_ID)).run();
    return null;
  }

  const token = randomBytes(32).toString("hex");
  const now = new Date();

  db.insert(bootstrap)
    .values({ id: BOOTSTRAP_ID, tokenHash: sha256(token), createdAt: now, attempts: 0 })
    .onConflictDoUpdate({
      target: bootstrap.id,
      set: { tokenHash: sha256(token), createdAt: now, attempts: 0 },
    })
    .run();

  return token;
}

export function announceBootstrapToken(token: string) {
  const baseUrl = loadEnv().baseUrl;
  const rule = "=".repeat(64);
  process.stdout.write(
    [
      "",
      rule,
      " Requester is not set up yet.",
      ` Open ${baseUrl.replace(/\/$/, "")}/setup and paste this token:`,
      "",
      `   ${token}`,
      "",
      " It is shown only in this container's logs and rotates on restart",
      " until the first admin account exists.",
      rule,
      "",
    ].join("\n"),
  );
}

export type SetupResult =
  | { ok: true; userId: string }
  | { ok: false; error: string; field?: "token" | "name" | "email" | "password" };

class AlreadySetupError extends Error {}
class TokenUnavailableError extends Error {}

function recordFailedAttempt(): boolean {
  const db = getDb();
  return db.transaction((tx) => {
    const updated = tx
      .update(bootstrap)
      .set({ attempts: sql`${bootstrap.attempts} + 1` })
      .where(eq(bootstrap.id, BOOTSTRAP_ID))
      .returning({ attempts: bootstrap.attempts })
      .get();

    if (!updated) return true;
    if (updated.attempts >= MAX_ATTEMPTS) {
      tx.delete(bootstrap).where(eq(bootstrap.id, BOOTSTRAP_ID)).run();
      return true;
    }
    return false;
  });
}

export type SetupInput = {
  token: string;
  name: string;
  email: string;
  password: string;
};

export async function completeSetup(input: SetupInput): Promise<SetupResult> {
  const db = getDb();

  if (!setupRequired()) {
    return { ok: false, error: "This instance is already set up." };
  }

  const row = db.select().from(bootstrap).where(eq(bootstrap.id, BOOTSTRAP_ID)).get();
  if (!row) {
    return { ok: false, error: "No setup token is active. Restart the container to generate one.", field: "token" };
  }

  if (!safeEqual(sha256(input.token.trim()), row.tokenHash)) {
    const lockedOut = recordFailedAttempt();
    return {
      ok: false,
      error: lockedOut
        ? "Too many failed attempts. Restart the container to generate a new setup token."
        : "That token does not match. Check the container logs.",
      field: "token",
    };
  }

  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();

  if (name.length < 1 || name.length > 80) {
    return { ok: false, error: "Enter a display name.", field: "name" };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return { ok: false, error: "Enter a valid email address.", field: "email" };
  }
  const problem = passwordProblem(input.password);
  if (problem) return { ok: false, error: problem, field: "password" };

  const passwordHash = await hashPassword(input.password);
  const userId = randomUUID();
  const now = new Date();

  try {
    db.transaction((tx) => {
      const existingUsers = tx.select({ n: sql<number>`count(*)` }).from(user).all()[0]?.n ?? 0;
      if (existingUsers > 0) {
        throw new AlreadySetupError();
      }

      const deleted = tx
        .delete(bootstrap)
        .where(and(eq(bootstrap.id, BOOTSTRAP_ID), eq(bootstrap.tokenHash, row.tokenHash)))
        .run();
      if (deleted.changes !== 1) {
        throw new TokenUnavailableError();
      }

      tx.insert(user)
        .values({
          id: userId,
          name,
          email,
          emailVerified: true,
          createdAt: now,
          updatedAt: now,
          role: "admin",
          banned: false,
        })
        .run();

      tx.insert(account)
        .values({
          id: randomUUID(),
          accountId: userId,
          providerId: "credential",
          userId,
          password: passwordHash,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    });
  } catch (error) {
    if (error instanceof AlreadySetupError) {
      return { ok: false, error: "This instance is already set up." };
    }
    if (error instanceof TokenUnavailableError) {
      return {
        ok: false,
        error: "No setup token is active. Restart the container to generate one.",
        field: "token",
      };
    }
    const message = error instanceof Error ? error.message : "";
    if (message.includes("UNIQUE") || message.includes("unique")) {
      return { ok: false, error: "An account with that email already exists.", field: "email" };
    }
    return { ok: false, error: "Could not create the account. Check the container logs." };
  }

  return { ok: true, userId };
}

/** Used by the admin panel later; kept here so account creation has one door. */
export async function createUserByAdmin(input: {
  name: string;
  email: string;
  password: string;
  role?: "admin" | "user";
}): Promise<SetupResult> {
  const db = getDb();
  const problem = passwordProblem(input.password);
  if (problem) return { ok: false, error: problem, field: "password" };

  const email = input.email.trim().toLowerCase();
  const passwordHash = await hashPassword(input.password);
  const userId = randomUUID();
  const now = new Date();

  try {
    db.transaction((tx) => {
      tx.insert(user)
        .values({
          id: userId,
          name: input.name.trim(),
          email,
          emailVerified: true,
          createdAt: now,
          updatedAt: now,
          role: input.role ?? "user",
          banned: false,
        })
        .run();
      tx.insert(account)
        .values({
          id: randomUUID(),
          accountId: userId,
          providerId: "credential",
          userId,
          password: passwordHash,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    });
  } catch {
    return { ok: false, error: "Could not create the account.", field: "email" };
  }

  return { ok: true, userId };
}