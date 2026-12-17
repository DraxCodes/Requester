import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { account, session, user } from "@/server/db/schema";
import {
  countActiveAdmins,
  lastAdminReasonFromCount,
  listUsersPage,
  type UserSummary,
} from "@/server/auth/users";

/**
 * Pagination must not weaken the last-admin rule. The page shows one slice; the
 * rule reads the whole roster, and both callers share one sentence.
 */

const BASE = Date.UTC(2026, 10, 25, 12, 0, 0);

function addUser(index: number, values: { role?: "admin" | "user"; banned?: boolean } = {}): UserSummary {
  const id = randomUUID();
  const at = new Date(BASE + index * 1_000);
  getDb()
    .insert(user)
    .values({
      id,
      name: `User ${index}`,
      email: `user-${index}@example.test`,
      emailVerified: true,
      createdAt: at,
      updatedAt: at,
      role: values.role ?? "user",
      banned: values.banned ?? false,
    })
    .run();
  return {
    id,
    name: `User ${index}`,
    email: `user-${index}@example.test`,
    role: values.role ?? "user",
    banned: values.banned ?? false,
  };
}

beforeEach(() => {
  getDb().delete(session).run();
  getDb().delete(account).run();
  getDb().delete(user).run();
});

describe("listUsersPage", () => {
  it("pages 23 accounts oldest-first without overlap", () => {
    const all = Array.from({ length: 23 }, (_, index) => addUser(index));

    const first = listUsersPage({ limit: 10, offset: 0 });
    const second = listUsersPage({ limit: 10, offset: 10 });
    const third = listUsersPage({ limit: 10, offset: 20 });

    expect(first).toHaveLength(10);
    expect(second).toHaveLength(10);
    expect(third).toHaveLength(3);
    expect([...first, ...second, ...third].map((row) => row.id)).toEqual(all.map((row) => row.id));
    expect(new Set([...first, ...second, ...third].map((row) => row.id)).size).toBe(23);
  });

  it("tie-breaks deterministically by id when createdAt is identical", () => {
    const sameTime = new Date(BASE);
    const ids = ["user-b", "user-a", "user-c"];
    for (const id of ids) {
      getDb()
        .insert(user)
        .values({
          id,
          name: id,
          email: `${id}@example.test`,
          emailVerified: true,
          createdAt: sameTime,
          updatedAt: sameTime,
          role: "user",
          banned: false,
        })
        .run();
    }

    const page = listUsersPage({ limit: 10, offset: 0 });
    expect(page.map((row) => row.id)).toEqual(["user-a", "user-b", "user-c"]);
  });
});

describe("the last-admin rule on a page", () => {
  it("counts only admins who can sign in", () => {
    addUser(0, { role: "admin" });
    addUser(1, { role: "admin", banned: true });
    addUser(2, { role: "admin" });
    addUser(3, { role: "user" });

    expect(countActiveAdmins()).toBe(2);
  });

  it("refuses the last active admin, and only that admin", () => {
    const only = addUser(0, { role: "admin" });
    const banned = addUser(1, { role: "admin", banned: true });
    const regular = addUser(2, { role: "user" });

    expect(countActiveAdmins()).toBe(1);
    expect(lastAdminReasonFromCount(only, 1)).toContain("last admin");
    // A banned admin is not protected: acting on them cannot reduce the admins
    // who can still sign in.
    expect(lastAdminReasonFromCount(banned, 1)).toBeNull();
    expect(lastAdminReasonFromCount(regular, 1)).toBeNull();
    expect(lastAdminReasonFromCount(only, 2)).toBeNull();
  });
});