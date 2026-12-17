import { afterEach, describe, expect, it } from "vitest";
import {
  DEV_ACCOUNT,
  devAutoLoginEnabled,
  devAutoLoginNotice,
  devAutoLoginRefusal,
  devDatabaseIsIsolated,
} from "../src/server/auth/dev-login";
import { MIN_PASSWORD_LENGTH } from "../src/server/auth/passwords";
import { resolveDevOrigin } from "../src/app/api/dev-sign-in/route";
import { resetEnvCache } from "../src/server/env";

/**
 * The whole safety of the dev auto sign-in rests on these predicates, so they
 * are tested from the outside: a production build must not be able to opt in,
 * even with the variable set to its most permissive value.
 */
const DEV_ENV = {
  NODE_ENV: "development",
  DEV_AUTO_LOGIN: "1",
  DATABASE_PATH: "./data/dev/requester.db",
};

const env = (overrides: Record<string, string | undefined> = {}) => ({ ...DEV_ENV, ...overrides });

describe("devAutoLoginEnabled", () => {
  it("is inert in production even when the opt-in is set", () => {
    expect(devAutoLoginEnabled(env({ NODE_ENV: "production" }))).toBe(false);
  });

  it("is inert during tests", () => {
    expect(devAutoLoginEnabled(env({ NODE_ENV: "test" }))).toBe(false);
  });

  it("requires the opt-in, not merely development", () => {
    expect(devAutoLoginEnabled({ NODE_ENV: "development", DATABASE_PATH: "./data/dev/requester.db" })).toBe(
      false,
    );
  });

  it("accepts only the literal 1 in development", () => {
    expect(devAutoLoginEnabled(DEV_ENV)).toBe(true);
    for (const value of ["0", "true", "yes", "", " 1"]) {
      expect(devAutoLoginEnabled(env({ DEV_AUTO_LOGIN: value }))).toBe(false);
    }
  });

  it("refuses when DATABASE_PATH is unset, because the default is the production file", () => {
    // `env.ts` falls back to ./data/requester.db outside production, which is the
    // host file compose mounts as the container's real database.
    expect(devAutoLoginEnabled({ NODE_ENV: "development", DEV_AUTO_LOGIN: "1" })).toBe(false);
  });

  it("refuses when the database is pointed at the production path", () => {
    for (const path of ["./data/requester.db", "data/requester.db", "./data/../data/requester.db"]) {
      expect(devAutoLoginEnabled(env({ DATABASE_PATH: path }))).toBe(false);
    }
  });

  it("ships a dev password the sign-up rules would accept, so creation cannot fail on validation", () => {
    expect(DEV_ACCOUNT.password.length).toBeGreaterThanOrEqual(MIN_PASSWORD_LENGTH);
  });

  it("keeps the dev account on a non-routable domain, never a real address", () => {
    expect(DEV_ACCOUNT.email.endsWith("@requester.local")).toBe(true);
  });
});

/**
 * The third gate, tested separately from the environment checks that surround
 * it: two variables and no database path would put a public admin password into
 * the real database.
 */
describe("devDatabaseIsIsolated", () => {
  it("accepts a database under a dev directory", () => {
    expect(devDatabaseIsIsolated({ DATABASE_PATH: "./data/dev/requester.db" })).toBe(true);
  });

  it("refuses the host path compose mounts as the production database", () => {
    expect(devDatabaseIsIsolated({ DATABASE_PATH: "./data/requester.db" })).toBe(false);
  });

  it("refuses the container path too, so one deployment shape cannot slip through", () => {
    expect(devDatabaseIsIsolated({ DATABASE_PATH: "/data/requester.db" })).toBe(false);
  });

  it("refuses an unset or blank path rather than guessing", () => {
    expect(devDatabaseIsIsolated({})).toBe(false);
    expect(devDatabaseIsIsolated({ DATABASE_PATH: "   " })).toBe(false);
  });
});

/**
 * The startup banner. Printing a setup token while auto sign-in is on is an
 * instruction that breaks the dev account, and silently ignoring the opt-in
 * sends the operator back to /setup with no explanation. Both are tested here
 * because both are invisible in a test run that never boots a server.
 */
describe("dev startup messages", () => {
  it("says nothing when the feature is off, so the normal setup banner can print", () => {
    expect(devAutoLoginNotice({ NODE_ENV: "development", DATABASE_PATH: "./data/dev/requester.db" })).toBeNull();
    expect(devAutoLoginNotice({ ...DEV_ENV, NODE_ENV: "production" })).toBeNull();
  });

  it("names the account and the three steps back to the real flow when it is on", () => {
    const notice = devAutoLoginNotice(DEV_ENV);
    expect(notice).toContain("dev@requester.local");
    expect(notice).toContain("DEV_AUTO_LOGIN");
    expect(notice).toContain("data/dev/requester.db");
    expect(notice).toContain("restart");
  });

  it("names the configured database rather than an example path", () => {
    // The gate accepts any path that is not the production file, so a hardcoded
    // one would tell an operator to delete a file they are not using.
    const notice = devAutoLoginNotice({ ...DEV_ENV, DATABASE_PATH: "./tmp/other-dev.db" });
    expect(notice).toContain("./tmp/other-dev.db");
    expect(notice).not.toContain("data/dev/requester.db");
  });

  it("stays silent when the opt-in worked", () => {
    expect(devAutoLoginRefusal(DEV_ENV)).toBeNull();
  });

  it("says nothing when the operator never opted in", () => {
    expect(devAutoLoginRefusal({ NODE_ENV: "development" })).toBeNull();
  });

  it("explains a refusal instead of letting the operator guess", () => {
    for (const path of [undefined, "./data/requester.db"]) {
      const refusal = devAutoLoginRefusal({ ...DEV_ENV, DATABASE_PATH: path });
      expect(refusal).toContain("DEV_AUTO_LOGIN ignored");
      expect(refusal).toContain("DATABASE_PATH");
    }
  });

  it("names a typo'd opt-in, which otherwise looks like a feature that does not exist", () => {
    for (const value of ["true", "yes", "on", " 1", "1 "]) {
      expect(devAutoLoginRefusal({ ...DEV_ENV, DEV_AUTO_LOGIN: value })).toContain("not a value this understands");
    }
  });

  it("stays quiet for an explicit off switch", () => {
    expect(devAutoLoginRefusal({ ...DEV_ENV, DEV_AUTO_LOGIN: "0" })).toBeNull();
    expect(devAutoLoginRefusal({ ...DEV_ENV, DEV_AUTO_LOGIN: "" })).toBeNull();
  });

  it("names NODE_ENV when the opt-in is set outside development", () => {
    const refusal = devAutoLoginRefusal({ ...DEV_ENV, NODE_ENV: "production" });
    expect(refusal).toContain("NODE_ENV");
    expect(refusal).toContain("production");
  });

  it("flattens a newline in the echoed value, so it cannot forge a log line", () => {
    // An environment variable can carry a newline. The echo is operator-typed,
    // but a second line in a startup log reads as a second message.
    const refusal = devAutoLoginRefusal({ ...DEV_ENV, DEV_AUTO_LOGIN: "1\n[requester] forged" });
    expect(refusal).not.toContain("\n");
    expect(refusal?.split("\n")).toHaveLength(1);
  });
});

describe("resolveDevOrigin", () => {
  const originalAllowed = process.env.DEV_ALLOWED_ORIGINS;
  const originalTrusted = process.env.TRUSTED_ORIGINS;

  afterEach(() => {
    if (originalAllowed === undefined) delete process.env.DEV_ALLOWED_ORIGINS;
    else process.env.DEV_ALLOWED_ORIGINS = originalAllowed;
    if (originalTrusted === undefined) delete process.env.TRUSTED_ORIGINS;
    else process.env.TRUSTED_ORIGINS = originalTrusted;
    resetEnvCache();
  });

  function req(headers: Record<string, string>): Request {
    return new Request("http://0.0.0.0:3001/api/dev-sign-in", { headers });
  }

  it("keeps localhost and 127.0.0.1 instead of forcing a Tailscale BASE_URL", () => {
    expect(resolveDevOrigin(req({ host: "localhost:3001" }))).toBe("http://localhost:3001");
    expect(resolveDevOrigin(req({ "x-forwarded-host": "127.0.0.1:3001", "x-forwarded-proto": "http" }))).toBe(
      "http://127.0.0.1:3001",
    );
  });

  it("accepts trustedOrigins and DEV_ALLOWED_ORIGINS", () => {
    process.env.TRUSTED_ORIGINS = "https://tailscale.example.ts.net";
    process.env.DEV_ALLOWED_ORIGINS = "http://192.168.1.50:3001";
    resetEnvCache();

    expect(
      resolveDevOrigin(req({ "x-forwarded-host": "tailscale.example.ts.net", "x-forwarded-proto": "https" })),
    ).toBe("https://tailscale.example.ts.net");
    expect(resolveDevOrigin(req({ host: "192.168.1.50:3001" }))).toBe("http://192.168.1.50:3001");
  });

  it("falls back to BASE_URL when Host is missing, 0.0.0.0, or untrusted", () => {
    expect(resolveDevOrigin(req({}))).toBe("https://requester.test");
    expect(resolveDevOrigin(req({ host: "0.0.0.0:3001" }))).toBe("https://requester.test");
    expect(resolveDevOrigin(req({ host: "evil.example" }))).toBe("https://requester.test");
  });
});