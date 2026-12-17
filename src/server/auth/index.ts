import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { admin } from "better-auth/plugins";
import { getDb } from "@/server/db";
import * as schema from "@/server/db/schema";
import { loadEnv } from "@/server/env";
import { hashPassword, verifyPassword } from "./passwords";

/**
 * Better Auth, constructed lazily.
 *
 * Lazy on purpose: `next build` collects page data without any secrets in the
 * environment, and a module-level `loadEnv()` throw would make the seam's build
 * check fail for a reason that has nothing to do with the code.
 *
 * Secure cookies are derived from BASE_URL, not from the request's
 * X-Forwarded-Proto. That is the deterministic choice behind a proxy: the
 * operator states the public origin once, and every response agrees with it.
 */

function createAuth() {
  const env = loadEnv();

  return betterAuth({
    appName: "Requester",
    baseURL: env.baseUrl,
    secret: env.authSecret,
    trustedOrigins: env.trustedOrigins,
    database: drizzleAdapter(getDb(), { provider: "sqlite", schema }),
    emailAndPassword: {
      enabled: true,
      // No public signup, ever. The first admin is written directly by
      // /setup, and later accounts are created by an admin.
      disableSignUp: true,
      minPasswordLength: 10,
      password: {
        hash: (password) => hashPassword(password),
        verify: ({ hash, password }) => verifyPassword(hash, password),
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: false },
    },
    advanced: {
      useSecureCookies: env.baseUrl.startsWith("https://"),
      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip", "x-real-ip", "x-forwarded-for"],
      },
    },
    plugins: [
      admin({ defaultRole: "user", adminRoles: ["admin"] }),
      // Must be last: it makes cookies set inside server actions stick.
      nextCookies(),
    ],
  });
}

type Auth = ReturnType<typeof createAuth>;

type GlobalWithAuth = typeof globalThis & {
  __requesterAuth?: Auth;
};

const globalForAuth = globalThis as GlobalWithAuth;

export function getAuth(): Auth {
  if (globalForAuth.__requesterAuth) return globalForAuth.__requesterAuth;
  const auth = createAuth();
  globalForAuth.__requesterAuth = auth;
  return auth;
}

/** Test-only: forces the next getAuth() to rebuild against a new environment. */
export function resetAuthCache() {
  globalForAuth.__requesterAuth = undefined;
}