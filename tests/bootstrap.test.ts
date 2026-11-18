import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { ensureBootstrapToken, setupRequired, completeSetup } from "@/server/auth/bootstrap";
import { getDb } from "@/server/db";
import { account, bootstrap, user } from "@/server/db/schema";

const ADMIN = {
  name: "Ada",
  email: "ada@example.test",
  password: "correct horse battery",
};

describe("first-admin bootstrap", () => {
  it("starts unconfigured and issues a rotating token", () => {
    expect(setupRequired()).toBe(true);

    const first = ensureBootstrapToken();
    const second = ensureBootstrapToken();

    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(second).toMatch(/^[a-f0-9]{64}$/);
    expect(first).not.toBe(second);

    // Only the hash is stored, and it matches the newest token.
    const row = getDb().select().from(bootstrap).where(eq(bootstrap.id, "setup")).get();
    expect(row).toBeDefined();
    expect(row?.tokenHash).not.toBe(second);
    expect(row?.tokenHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("rejects a wrong token without creating a user", async () => {
    const token = ensureBootstrapToken()!;
    const result = await completeSetup({ ...ADMIN, token: "0".repeat(64) });

    expect(result.ok).toBe(false);
    expect(setupRequired()).toBe(true);
    expect(getDb().select().from(user).all()).toHaveLength(0);
    expect(token).toHaveLength(64);
  });

  it("rejects a password that is too short", async () => {
    const token = ensureBootstrapToken()!;
    const result = await completeSetup({ ...ADMIN, password: "short", token });

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.field).toBe("password");
  });

  it("creates exactly one admin with a hashed password", async () => {
    const token = ensureBootstrapToken()!;
    const result = await completeSetup({ ...ADMIN, token });

    expect(result.ok).toBe(true);
    expect(setupRequired()).toBe(false);

    const users = getDb().select().from(user).all();
    expect(users).toHaveLength(1);
    expect(users[0]?.role).toBe("admin");
    expect(users[0]?.email).toBe(ADMIN.email);

    const accounts = getDb().select().from(account).all();
    expect(accounts).toHaveLength(1);
    expect(accounts[0]?.providerId).toBe("credential");
    expect(accounts[0]?.password).not.toBe(ADMIN.password);
    expect(accounts[0]?.password?.startsWith("$argon2id$")).toBe(true);

    // The token is spent, and no further setup is possible.
    expect(getDb().select().from(bootstrap).all()).toHaveLength(0);
    const again = await completeSetup({ ...ADMIN, email: "other@example.test", token });
    expect(again.ok).toBe(false);
    expect(getDb().select().from(user).all()).toHaveLength(1);
  });

  it("clears the bootstrap row once a user exists", () => {
    expect(ensureBootstrapToken()).toBeNull();
    expect(getDb().select().from(bootstrap).all()).toHaveLength(0);
  });
});