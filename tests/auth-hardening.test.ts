import { beforeEach, describe, expect, it, vi } from "vitest";

const headersMock = vi.fn();
const cookiesMock = vi.fn();
const redirectMock = vi.fn((target: string) => {
  throw Object.assign(new Error(`REDIRECT:${target}`), { redirectTarget: target });
});

vi.mock("next/headers", () => ({
  headers: () => headersMock(),
  cookies: () => cookiesMock(),
}));

vi.mock("next/navigation", () => ({
  redirect: (target: string) => redirectMock(target),
}));

import { getAuth, resetAuthCache } from "@/server/auth";
import {
  checkAndRecordLoginAttempt,
  LOGIN_RATE_LIMIT_MAX_ATTEMPTS,
  LOGIN_RATE_LIMIT_MESSAGE,
  LOGIN_RATE_LIMIT_WINDOW_MS,
  resetLoginRateLimit,
  safeLoginNext,
} from "@/server/auth/rate-limit";
import { createUserByAdmin } from "@/server/auth/bootstrap";
import { getSessionUser } from "@/server/auth/session";
import { GET as authGet, POST as authPost } from "../src/app/api/auth/[...all]/route";
import { signOut } from "../src/app/sign-out";
import { submitLogin } from "../src/app/(auth)/login/actions";
import { getDb } from "@/server/db";
import { session as sessionTable, user as userTable } from "@/server/db/schema";
import { eq } from "drizzle-orm";
import { loadEnv } from "@/server/env";

beforeEach(() => {
  headersMock.mockReset();
  cookiesMock.mockReset();
  redirectMock.mockClear();
  resetLoginRateLimit();
  getDb().delete(sessionTable).run();
  getDb().delete(userTable).run();
});

describe("globalThis auth singleton cache", () => {
  it("reuses the instance across calls and clears it with resetAuthCache", () => {
    const first = getAuth();
    const second = getAuth();
    expect(first).toBe(second);

    resetAuthCache();
    const third = getAuth();
    expect(third).not.toBe(first);
  });
});

describe("login rate limiting and safe ?next= redirects", () => {
  it("validates ?next= to stay on-origin and off /login", () => {
    expect(safeLoginNext("/")).toBe("/");
    expect(safeLoginNext("/browse?q=alien#top")).toBe("/browse?q=alien#top");
    expect(safeLoginNext("//evil.example")).toBe("/");
    expect(safeLoginNext("/\\evil.example")).toBe("/");
    expect(safeLoginNext("https://evil.example/")).toBe("/");
    expect(safeLoginNext("/login")).toBe("/");
    expect(safeLoginNext("/login?next=/")).toBe("/");
    expect(safeLoginNext(["/requests", "/settings"])).toBe("/requests");
  });

  it("enforces sliding window per IP and per email, and resets after the window", () => {
    const t0 = 1_700_000_000_000;
    for (let i = 0; i < LOGIN_RATE_LIMIT_MAX_ATTEMPTS; i += 1) {
      expect(checkAndRecordLoginAttempt({ ip: "1.2.3.4", email: "a@test", now: t0 + i })).toBe(true);
    }
    // Same IP with a different email is blocked.
    expect(checkAndRecordLoginAttempt({ ip: "1.2.3.4", email: "b@test", now: t0 + 100 })).toBe(false);
    // Same email from a different IP is blocked.
    expect(checkAndRecordLoginAttempt({ ip: "5.6.7.8", email: "a@test", now: t0 + 100 })).toBe(false);
    // Different IP + different email is allowed.
    expect(checkAndRecordLoginAttempt({ ip: "5.6.7.8", email: "b@test", now: t0 + 100 })).toBe(true);
    // Window expires after 5 minutes.
    expect(
      checkAndRecordLoginAttempt({
        ip: "1.2.3.4",
        email: "a@test",
        now: t0 + LOGIN_RATE_LIMIT_WINDOW_MS + 10,
      }),
    ).toBe(true);
  });

  it("blocks submitLogin after 10 attempts and redirects to safe ?next= on success", async () => {
    await createUserByAdmin({ name: "Ada", email: "ada@example.test", password: "correct horse battery" });
    headersMock.mockResolvedValue(
      new Headers({ origin: loadEnv().baseUrl, "x-forwarded-for": "10.0.0.42" }),
    );

    for (let i = 0; i < LOGIN_RATE_LIMIT_MAX_ATTEMPTS; i += 1) {
      const data = new FormData();
      data.set("email", "ada@example.test");
      data.set("password", "wrong password");
      data.set("next", "/requests");
      const res = await submitLogin(null, data);
      expect(res?.error).toBe("That email and password do not match.");
    }

    const blockedData = new FormData();
    blockedData.set("email", "ada@example.test");
    blockedData.set("password", "correct horse battery");
    const blocked = await submitLogin(null, blockedData);
    expect(blocked).toEqual({ error: LOGIN_RATE_LIMIT_MESSAGE });

    // After resetting, signing in redirects to safe ?next=, and rejects unsafe ?next=.
    resetLoginRateLimit();
    const okData = new FormData();
    okData.set("email", "ada@example.test");
    okData.set("password", "correct horse battery");
    okData.set("next", "/requests?tab=all");
    await expect(submitLogin(null, okData)).rejects.toThrow("REDIRECT:/requests?tab=all");

    const unsafeData = new FormData();
    unsafeData.set("email", "ada@example.test");
    unsafeData.set("password", "correct horse battery");
    unsafeData.set("next", "//evil.example");
    await expect(submitLogin(null, unsafeData)).rejects.toThrow("REDIRECT:/");
  });
});

describe("blocking /api/auth/admin/*", () => {
  it("returns 404 for GET and POST on /api/auth/admin/* routes", async () => {
    for (const url of [
      "https://requester.test/api/auth/admin",
      "https://requester.test/api/auth/admin/list-users",
      "https://requester.test/api/auth/%61dmin/set-role",
      "https://requester.test/api/auth//admin/ban-user",
    ]) {
      const getRes = await authGet(new Request(url, { method: "GET" }));
      const postRes = await authPost(new Request(url, { method: "POST" }));
      expect(getRes.status).toBe(404);
      expect(postRes.status).toBe(404);
    }

    const sessionRes = await authGet(new Request("https://requester.test/api/auth/get-session"));
    expect(sessionRes.status).not.toBe(404);
  });
});

describe("getSessionUser banned rejection and signOut cookie cleanup", () => {
  it("rejects a banned user even if a session row exists", async () => {
    const created = await createUserByAdmin({
      name: "Banned User",
      email: "banned@example.test",
      password: "a very good password",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const signInRes = await getAuth().api.signInEmail({
      body: { email: "banned@example.test", password: "a very good password" },
      headers: new Headers({ origin: loadEnv().baseUrl }),
      asResponse: true,
    });
    const cookie = signInRes.headers
      .getSetCookie()
      .find((c) => c.toLowerCase().includes("session_token"))!
      .split(";")[0]!;

    getDb()
      .update(userTable)
      .set({ banned: true })
      .where(eq(userTable.id, created.userId))
      .run();

    headersMock.mockResolvedValue(new Headers({ cookie }));
    expect(await getSessionUser()).toBeNull();
  });

  it("clears Better Auth cookies in signOut catch block when API signOut throws", async () => {
    headersMock.mockRejectedValue(new Error("boom"));
    const deleted: string[] = [];
    cookiesMock.mockResolvedValue({
      getAll: () => [
        { name: "better-auth.session_token", value: "x" },
        { name: "__Secure-better-auth.session_token", value: "y" },
        { name: "other-cookie", value: "z" },
      ],
      delete: (name: string) => deleted.push(name),
    });

    await expect(signOut()).rejects.toThrow("REDIRECT:/login");
    expect(deleted).toContain("better-auth.session_token");
    expect(deleted).toContain("__Secure-better-auth.session_token");
    expect(deleted).not.toContain("other-cookie");
  });
});
