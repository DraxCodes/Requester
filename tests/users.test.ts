import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import {
  changeRole,
  createAccount,
  listUsers,
  resetUserPassword,
  setBanned,
  type UserAdminApi,
  type UserDeps,
} from "@/server/auth/users";
import { getDb } from "@/server/db";
import { account, session, user } from "@/server/db/schema";

/**
 * The rules Better Auth does not enforce for us: self-protection, the last
 * admin, and the password floor on admin-created accounts. The stub API below
 * writes the same rows the plugin would, so the tests read the state a panel
 * user would see.
 */

const headers = new Headers();

function seed(values: {
  name?: string;
  email?: string;
  role?: "admin" | "user";
  banned?: boolean;
}): string {
  const id = randomUUID();
  const now = new Date();
  getDb()
    .insert(user)
    .values({
      id,
      name: values.name ?? "Test User",
      email: values.email ?? `${id}@example.test`,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
      role: values.role ?? "user",
      banned: values.banned ?? false,
    })
    .run();
  return id;
}

function reading(id: string) {
  return getDb().select().from(user).where(eq(user.id, id)).get();
}

function stubApi(): { api: UserAdminApi; calls: Array<{ name: string; body: Record<string, unknown> }> } {
  const calls: Array<{ name: string; body: Record<string, unknown> }> = [];
  const now = new Date();

  const api: UserAdminApi = {
    async createUser({ body }) {
      calls.push({ name: "createUser", body });
      getDb()
        .insert(user)
        .values({
          id: randomUUID(),
          name: String(body.name),
          email: String(body.email),
          emailVerified: true,
          createdAt: now,
          updatedAt: now,
          role: body.role === "admin" ? "admin" : "user",
          banned: false,
        })
        .run();
      return {};
    },
    async setRole({ body }) {
      calls.push({ name: "setRole", body });
      getDb()
        .update(user)
        .set({ role: body.role, updatedAt: now })
        .where(eq(user.id, body.userId))
        .run();
      return {};
    },
    async banUser({ body }) {
      calls.push({ name: "banUser", body });
      getDb()
        .update(user)
        .set({ banned: true, banExpires: null, updatedAt: now })
        .where(eq(user.id, body.userId))
        .run();
      getDb().delete(session).where(eq(session.userId, body.userId)).run();
      return {};
    },
    async unbanUser({ body }) {
      calls.push({ name: "unbanUser", body });
      getDb()
        .update(user)
        .set({ banned: false, banExpires: null, banReason: null, updatedAt: now })
        .where(eq(user.id, body.userId))
        .run();
      return {};
    },
    async setUserPassword({ body }) {
      calls.push({ name: "setUserPassword", body });
      return { status: true };
    },
  };

  return { api, calls };
}

function deps(api: UserAdminApi): UserDeps {
  return { api, headers };
}

beforeEach(() => {
  getDb().delete(session).run();
  getDb().delete(account).run();
  getDb().delete(user).run();
});

describe("who may act", () => {
  it("refuses every mutation from a non-admin, before any API call", async () => {
    const target = seed({ role: "user" });
    const actor = { id: randomUUID(), role: "user" as const };
    const { api, calls } = stubApi();

    const created = await createAccount(
      actor,
      { name: "New Person", email: "new@example.test", password: "a long password" },
      deps(api),
    );
    const role = await changeRole(actor, target, "admin", deps(api));
    const banned = await setBanned(actor, target, true, deps(api));

    expect(created.ok).toBe(false);
    expect(role.ok).toBe(false);
    expect(banned.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("refuses to change the actor's own role or ban the actor", async () => {
    const adminId = seed({ role: "admin", email: "admin@example.test" });
    const actor = { id: adminId, role: "admin" as const };
    const { api, calls } = stubApi();

    const role = await changeRole(actor, adminId, "user", deps(api));
    const banned = await setBanned(actor, adminId, true, deps(api));

    expect(role.ok).toBe(false);
    if (!role.ok) expect(role.error).toMatch(/own role/i);
    expect(banned.ok).toBe(false);
    if (!banned.ok) expect(banned.error).toMatch(/ban yourself/i);
    expect(calls).toHaveLength(0);
  });

  it("refuses to demote or ban the last remaining admin", async () => {
    const onlyAdmin = seed({ role: "admin", email: "solo@example.test" });
    // An actor that is an admin but not a row: the panel cannot produce this,
    // but it isolates the guard from self-protection.
    const actor = { id: randomUUID(), role: "admin" as const };
    const { api, calls } = stubApi();

    const role = await changeRole(actor, onlyAdmin, "user", deps(api));
    const banned = await setBanned(actor, onlyAdmin, true, deps(api));

    expect(role.ok).toBe(false);
    if (!role.ok) expect(role.error).toMatch(/last admin/i);
    expect(banned.ok).toBe(false);
    expect(reading(onlyAdmin)?.role).toBe("admin");
    expect(reading(onlyAdmin)?.banned).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("serializes concurrent last-admin decisions", async () => {
    const first = seed({ role: "admin", email: "first@example.test" });
    const second = seed({ role: "admin", email: "second@example.test" });
    const actor = { id: randomUUID(), role: "admin" as const };
    const { api } = stubApi();

    const results = await Promise.all([
      changeRole(actor, first, "user", deps(api)),
      changeRole(actor, second, "user", deps(api)),
    ]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    const admins = getDb().select().from(user).all().filter((row) => row.role === "admin");
    expect(admins).toHaveLength(1);
  });
});

describe("creating an account", () => {
  const actor = { id: randomUUID(), role: "admin" as const };

  it("creates a user, never returns or logs the password", async () => {
    const { api, calls } = stubApi();
    const password = "a very good password";
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    try {
      const result = await createAccount(
        actor,
        { name: "Dana Whitmore", email: "Dana@Example.test", password },
        deps(api),
      );

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.user).toMatchObject({ name: "Dana Whitmore", email: "dana@example.test", role: "user" });
        expect(JSON.stringify(result)).not.toContain(password);
      }
      // The plugin must receive the password; the response and the log must not.
      expect(calls[0]?.body.role).toBe("user");
      const written = (stderr.mock.calls as unknown[][]).map((call) => String(call[0])).join("");
      expect(written).not.toContain(password);
      expect(listUsers()).toHaveLength(1);
    } finally {
      stderr.mockRestore();
    }
  });

  it("validates the name, the email and the password bounds", async () => {
    const { api, calls } = stubApi();
    const good = { name: "Dana", email: "dana@example.test", password: "a very good password" };

    const noName = await createAccount(actor, { ...good, name: "  " }, deps(api));
    const badEmail = await createAccount(actor, { ...good, email: "nope" }, deps(api));
    const short = await createAccount(actor, { ...good, password: "123456789" }, deps(api));
    const long = await createAccount(actor, { ...good, password: "a".repeat(257) }, deps(api));

    expect(noName.ok).toBe(false);
    expect(badEmail.ok).toBe(false);
    expect(short.ok).toBe(false);
    if (!short.ok) expect(short.error).toMatch(/at least 10/i);
    // The same house rule the bootstrap uses: 10 to 256.
    expect(long.ok).toBe(false);
    if (!long.ok) expect(long.error).toMatch(/too long/i);
    expect(calls).toHaveLength(0);
  });

  it("refuses a duplicate email without calling the plugin", async () => {
    seed({ email: "taken@example.test" });
    const { api, calls } = stubApi();

    const result = await createAccount(
      actor,
      { name: "Someone", email: "taken@example.test", password: "a very good password" },
      deps(api),
    );

    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe("ban and unban", () => {
  it("bans without an expiry, and unban does not change the role", async () => {
    const adminId = seed({ role: "admin", email: "admin@example.test" });
    const target = seed({ role: "user", email: "dana@example.test" });
    const actor = { id: adminId, role: "admin" as const };
    const { api, calls } = stubApi();

    const banned = await setBanned(actor, target, true, deps(api));
    expect(banned.ok).toBe(true);
    const banCall = calls.find((call) => call.name === "banUser");
    expect(banCall?.body).toEqual({ userId: target });
    expect(reading(target)?.banned).toBe(true);

    const unbanned = await setBanned(actor, target, false, deps(api));
    expect(unbanned.ok).toBe(true);
    const unbanCall = calls.find((call) => call.name === "unbanUser");
    expect(unbanCall?.body).toEqual({ userId: target });
    expect(reading(target)?.banned).toBe(false);
    expect(reading(target)?.role).toBe("user");
  });

  it("lets an admin be demoted when another admin remains", async () => {
    const actorId = seed({ role: "admin", email: "actor@example.test" });
    const target = seed({ role: "admin", email: "other@example.test" });
    const { api, calls } = stubApi();

    const result = await changeRole({ id: actorId, role: "admin" }, target, "user", deps(api));

    expect(result.ok).toBe(true);
    expect(calls[0]?.name).toBe("setRole");
    expect(reading(target)?.role).toBe("user");
  });

  it("does not treat a banned admin as the last admin", async () => {
    // Banning or demoting a banned admin cannot reduce who can sign in, so the
    // guard must not fire on them. The spec says "unbanned admin" for this reason.
    const target = seed({ role: "admin", banned: true, email: "banned-admin@example.test" });
    const actor = { id: randomUUID(), role: "admin" as const };
    const { api } = stubApi();

    const result = await changeRole(actor, target, "user", deps(api));

    expect(result.ok).toBe(true);
    expect(reading(target)?.role).toBe("user");
  });
});

describe("plugin errors", () => {
  const actor = { id: randomUUID(), role: "admin" as const };

  it("maps a duplicate email the plugin reports, without the raw text", async () => {
    const { api } = stubApi();
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    try {
      const result = await createAccount(
        actor,
        { name: "Dana", email: "dana@example.test", password: "a very good password" },
        deps({
          ...api,
          async createUser() {
            throw Object.assign(new Error("Unique constraint failed on the fields: (`email`)"), {
              status: 400,
            });
          },
        }),
      );

      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toBe("An account with that email already exists.");
      const written = (stderr.mock.calls as unknown[][]).map((call) => String(call[0])).join("");
      expect(written).not.toMatch(/unique constraint/i);
    } finally {
      stderr.mockRestore();
    }
  });

  it("replaces an unknown plugin failure with one fixed sentence", async () => {
    const actorId = seed({ role: "admin", email: "admin@example.test" });
    const target = seed({ role: "user", email: "dana@example.test" });
    const { api } = stubApi();
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    try {
      const result = await changeRole({ id: actorId, role: "admin" }, target, "admin", deps({
        ...api,
        async setRole() {
          throw new Error("PRISMA exploded: postgres://user:secret@host/db");
        },
      }));

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error).toBe("Could not save the account change. Check the container logs.");
        expect(result.error).not.toMatch(/prisma|postgres|secret/i);
      }
      const written = (stderr.mock.calls as unknown[][]).map((call) => String(call[0])).join("");
      expect(written).not.toMatch(/prisma|postgres|secret/i);
    } finally {
      stderr.mockRestore();
    }
  });
});

describe("resetting an account password", () => {
  it("refuses a non-admin, self-reset, or invalid password before calling the plugin", async () => {
    const adminId = seed({ role: "admin", email: "admin@example.test" });
    const target = seed({ role: "user", email: "dana@example.test" });
    const { api, calls } = stubApi();

    const nonAdmin = await resetUserPassword(
      { id: randomUUID(), role: "user" },
      target,
      "valid password 123",
      deps(api),
    );
    const selfReset = await resetUserPassword(
      { id: adminId, role: "admin" },
      adminId,
      "valid password 123",
      deps(api),
    );
    const tooShort = await resetUserPassword(
      { id: adminId, role: "admin" },
      target,
      "short",
      deps(api),
    );

    expect(nonAdmin.ok).toBe(false);
    expect(selfReset.ok).toBe(false);
    expect(tooShort.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("calls setUserPassword for another account and never leaks the password", async () => {
    const adminId = seed({ role: "admin", email: "admin@example.test" });
    const target = seed({ role: "user", email: "dana@example.test" });
    const { api, calls } = stubApi();

    const result = await resetUserPassword(
      { id: adminId, role: "admin" },
      target,
      "new secret password",
      deps(api),
    );

    expect(result.ok).toBe(true);
    expect(calls).toEqual([
      { name: "setUserPassword", body: { userId: target, newPassword: "new secret password" } },
    ]);
    expect(JSON.stringify(result)).not.toContain("new secret password");
  });
});