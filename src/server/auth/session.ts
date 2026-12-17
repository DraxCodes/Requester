import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { sql } from "drizzle-orm";
import { getDb } from "@/server/db";
import { user } from "@/server/db/schema";
import { getAuth } from "./index";
import { devAutoLoginEnabled } from "./dev-login";

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  role: "admin" | "user";
};

/**
 * The one place a session becomes a user. Every protected route reaches this
 * through the (app) layout guard, never through a per-route check.
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session?.user) return null;

  const record = session.user as {
    id: string;
    name: string;
    email: string;
    role?: string | null;
    banned?: boolean | null;
  };
  if (record.banned) return null;

  return {
    id: record.id,
    name: record.name,
    email: record.email,
    role: record.role === "admin" ? "admin" : "user",
  };
}

export async function requireUser(): Promise<SessionUser> {
  const current = await getSessionUser();
  if (!current) {
    // The dev viewing surface signs itself in; see server/auth/dev-login.ts for
    // the double gate that keeps this inert in production.
    if (devAutoLoginEnabled()) redirect("/api/dev-sign-in");
    redirect("/login");
  }
  return current;
}

export async function requireAdmin(): Promise<SessionUser> {
  const current = await requireUser();
  if (current.role !== "admin") redirect("/");
  return current;
}

export function countUsers(): number {
  const rows = getDb().select({ n: sql<number>`count(*)` }).from(user).all();
  return rows[0]?.n ?? 0;
}

export function setupRequired(): boolean {
  return countUsers() === 0;
}