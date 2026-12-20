import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getAuth } from "@/server/auth";
import { createUserByAdmin } from "@/server/auth/bootstrap";
import {
  changeOwnPassword,
  changeRole,
  createAccount,
  deleteAccount,
  resetUserPassword,
  revokeUserSessions,
  setBanned,
  type Actor,
} from "@/server/auth/users";
import { getDb } from "@/server/db";
import { session as sessionTable } from "@/server/db/schema";
import { loadEnv } from "@/server/env";

/**
 * The properties the panel borrows from Better Auth, proven against the real
 * plugin rather than a stub.
 *
 * The design leans on two behaviours: a ban ends the account's live sessions
 * (`banUser` deletes them), and a demotion lands on the next request (no cookie
 * cache, and the session join reads the user row fresh). A stub that imitates
 * both would pass even if the plugin stopped doing either, so this file calls
 * `getAuth().api` for everything and drives real sign-ins.
 *
 * It owns its database (Vitest's setup gives every file one) and never clears
 * rows: the admin created in `beforeAll` is the caller for every mutation.
 */

const ADMIN = { name: "Panel Admin", email: "panel-admin@example.test", password: "admin password 123" };
const MEMBER = { name: "Dana Whitmore", email: "panel-dana@example.test", password: "dana password 123" };

const origin = () => new Headers({ origin: loadEnv().baseUrl });

function cookieFrom(response: Response): string {
  const cookies = response.headers.getSetCookie?.() ?? [];
  const match = cookies.find((cookie) => cookie.toLowerCase().includes("session_token"));
  if (!match) throw new Error("sign-in returned no session cookie");
  return match.split(";")[0] ?? "";
}

async function signIn(email: string, password: string): Promise<Headers> {
  const response = await getAuth().api.signInEmail({
    body: { email, password },
    headers: origin(),
    asResponse: true,
  });
  return new Headers({ origin: loadEnv().baseUrl, cookie: cookieFrom(response) });
}

/** Null when the cookie no longer resolves, which is what a ban must produce. */
async function sessionRole(headers: Headers): Promise<string | null> {
  try {
    const session = await getAuth().api.getSession({ headers });
    return (session?.user as { role?: string } | undefined)?.role ?? null;
  } catch {
    return null;
  }
}

function sessionsFor(userId: string) {
  return getDb().select().from(sessionTable).where(eq(sessionTable.userId, userId)).all();
}

let adminId = "";
let adminHeaders: Headers;
let memberId = "";

beforeAll(async () => {
  const created = await createUserByAdmin({ ...ADMIN, role: "admin" });
  expect(created.ok).toBe(true);
  if (!created.ok) throw new Error(created.error);

  adminId = created.userId;
  adminHeaders = await signIn(ADMIN.email, ADMIN.password);
});

describe("through the real plugin", () => {
  it("creates a credential account that can sign in", async () => {
    const actor: Actor = { id: adminId, role: "admin" };

    const result = await createAccount(actor, MEMBER, { headers: adminHeaders });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    memberId = result.user.id;

    const memberHeaders = await signIn(MEMBER.email, MEMBER.password);
    expect(await sessionRole(memberHeaders)).toBe("user");
  });

  it("ends the account's live sessions when it is banned", async () => {
    const memberHeaders = await signIn(MEMBER.email, MEMBER.password);
    expect(sessionsFor(memberId).length).toBeGreaterThan(0);

    const result = await setBanned({ id: adminId, role: "admin" }, memberId, true, {
      headers: adminHeaders,
    });

    expect(result.ok).toBe(true);
    expect(sessionsFor(memberId)).toHaveLength(0);
    expect(await sessionRole(memberHeaders)).toBeNull();
  });

  it("applies a demotion on the account's next request, with no re-sign-in", async () => {
    const actor: Actor = { id: adminId, role: "admin" };

    expect((await setBanned(actor, memberId, false, { headers: adminHeaders })).ok).toBe(true);
    expect((await changeRole(actor, memberId, "admin", { headers: adminHeaders })).ok).toBe(true);

    // A session minted while the account is an admin…
    const memberAdminHeaders = await signIn(MEMBER.email, MEMBER.password);
    expect(await sessionRole(memberAdminHeaders)).toBe("admin");

    expect((await changeRole(actor, memberId, "user", { headers: adminHeaders })).ok).toBe(true);

    // …reads the new role on the next request. That is the whole reason the
    // panel may mutate without a re-auth step.
    expect(await sessionRole(memberAdminHeaders)).toBe("user");
  });

  it("resets a user's password via setUserPassword so the new password signs in", async () => {
    const actor: Actor = { id: adminId, role: "admin" };
    const newPassword = "brand new password 123";

    const result = await resetUserPassword(actor, memberId, newPassword, { headers: adminHeaders });
    expect(result.ok).toBe(true);

    const oldSignIn = await getAuth().api.signInEmail({
      body: { email: MEMBER.email, password: MEMBER.password },
      headers: origin(),
      asResponse: true,
    });
    expect(oldSignIn.ok).toBe(false);

    const newHeaders = await signIn(MEMBER.email, newPassword);
    expect(await sessionRole(newHeaders)).toBe("user");
  });

  it("changes the signed-in admin password only when current password verifies", async () => {
    const actor: Actor = { id: adminId, role: "admin" };
    const updatedPassword = "updated admin password 456";

    const wrong = await changeOwnPassword(
      actor,
      { currentPassword: "wrong password 123", newPassword: updatedPassword },
      { headers: adminHeaders },
    );
    expect(wrong.ok).toBe(false);

    const ok = await changeOwnPassword(
      actor,
      { currentPassword: ADMIN.password, newPassword: updatedPassword },
      { headers: adminHeaders },
    );
    expect(ok.ok).toBe(true);

    const oldSignIn = await getAuth().api.signInEmail({
      body: { email: ADMIN.email, password: ADMIN.password },
      headers: origin(),
      asResponse: true,
    });
    expect(oldSignIn.ok).toBe(false);

    adminHeaders = await signIn(ADMIN.email, updatedPassword);
    expect(await sessionRole(adminHeaders)).toBe("admin");
  });

  it("revokes other devices for self while keeping the current session alive", async () => {
    const actor: Actor = { id: adminId, role: "admin" };
    const otherAdminHeaders = await signIn(ADMIN.email, "updated admin password 456");
    expect(await sessionRole(otherAdminHeaders)).toBe("admin");

    const res = await revokeUserSessions(actor, adminId, { headers: adminHeaders });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.revoked).toBeGreaterThanOrEqual(1);

    expect(await sessionRole(adminHeaders)).toBe("admin");
    expect(await sessionRole(otherAdminHeaders)).toBeNull();
  });

  it("deletes another account via removeUser and ends its live sessions", async () => {
    const actor: Actor = { id: adminId, role: "admin" };
    const memberHeaders = await signIn(MEMBER.email, "brand new password 123");
    expect(await sessionRole(memberHeaders)).toBe("user");

    const res = await deleteAccount(actor, memberId, { headers: adminHeaders });
    expect(res.ok).toBe(true);
    expect(sessionsFor(memberId)).toHaveLength(0);
    expect(await sessionRole(memberHeaders)).toBeNull();
  });
});