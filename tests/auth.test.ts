import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getAuth } from "@/server/auth";
import { createUserByAdmin } from "@/server/auth/bootstrap";
import { getDb } from "@/server/db";
import { session as sessionTable, user as userTable } from "@/server/db/schema";
import { loadEnv } from "@/server/env";

const EMAIL = "grace@example.test";
const PASSWORD = "a very good password";

function sessionCookieFrom(response: Response): string | null {
  const cookies = response.headers.getSetCookie?.() ?? [];
  const match = cookies.find((cookie) => cookie.toLowerCase().includes("session_token"));
  if (!match) return null;
  return match.split(";")[0] ?? null;
}

async function signIn(): Promise<Response> {
  return getAuth().api.signInEmail({
    body: { email: EMAIL, password: PASSWORD },
    headers: new Headers({ origin: loadEnv().baseUrl }),
    asResponse: true,
  });
}

beforeAll(async () => {
  const created = await createUserByAdmin({ name: "Grace", email: EMAIL, password: PASSWORD });
  expect(created.ok).toBe(true);
});

describe("session cookies behind a proxy", () => {
  it("sets HttpOnly, Secure and SameSite=Lax because BASE_URL is https", async () => {
    const response = await signIn();
    const cookies = response.headers.getSetCookie?.() ?? [];
    const sessionCookie = cookies.find((cookie) => cookie.toLowerCase().includes("session_token"));

    expect(sessionCookie, "a session cookie must be issued").toBeDefined();
    const lower = sessionCookie!.toLowerCase();
    expect(lower).toContain("httponly");
    expect(lower).toContain("secure");
    expect(lower).toContain("samesite=lax");
  });

  it("issues a distinct server-generated session per sign-in", async () => {
    const first = sessionCookieFrom(await signIn());
    const second = sessionCookieFrom(await signIn());

    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(first).not.toBe(second);
  });

  it("does not invalidate an existing session when another device signs in", async () => {
    const first = sessionCookieFrom(await signIn());
    const second = sessionCookieFrom(await signIn());

    const firstSession = await getAuth().api.getSession({ headers: new Headers({ cookie: first! }) });
    const secondSession = await getAuth().api.getSession({ headers: new Headers({ cookie: second! }) });

    expect(firstSession?.user.email).toBe(EMAIL);
    expect(secondSession?.user.email).toBe(EMAIL);
    expect(firstSession?.session.id).not.toBe(secondSession?.session.id);
  });

  it("rejects a revoked session on the next request", async () => {
    const cookie = sessionCookieFrom(await signIn());
    const before = await getAuth().api.getSession({ headers: new Headers({ cookie: cookie! }) });
    expect(before?.user.email).toBe(EMAIL);

    // Revocation is a server-side row delete: the cookie keeps existing, the
    // session does not.
    const target = getDb().select().from(userTable).where(eq(userTable.email, EMAIL)).get()!;
    getDb().delete(sessionTable).where(eq(sessionTable.userId, target.id)).run();

    const after = await getAuth().api.getSession({ headers: new Headers({ cookie: cookie! }) });
    expect(after).toBeNull();
  });

  it("rejects the wrong password without revealing whether the account exists", async () => {
    async function attempt(email: string, password: string): Promise<Response> {
      return getAuth().api.signInEmail({
        body: { email, password },
        headers: new Headers({ origin: loadEnv().baseUrl }),
        asResponse: true,
      });
    }

    const wrongPassword = await attempt(EMAIL, "definitely not it");
    const unknownAccount = await attempt("nobody@example.test", "definitely not it");

    expect(wrongPassword.ok).toBe(false);
    expect(unknownAccount.ok).toBe(false);
    expect(wrongPassword.status).toBe(unknownAccount.status);

    // Same status and same message: nothing to learn from failure alone.
    const [wrongBody, unknownBody] = await Promise.all([wrongPassword.text(), unknownAccount.text()]);
    expect(wrongBody).toBe(unknownBody);
  });
});