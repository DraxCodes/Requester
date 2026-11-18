import { afterEach, describe, expect, it } from "vitest";
import { loadEnv, resetEnvCache } from "@/server/env";

const original = { ...process.env };

// `process.env.NODE_ENV` is typed read-only in @types/node, so tests go through
// the index signature rather than fighting the declaration.
const env = process.env as Record<string, string | undefined>;

function set(values: Record<string, string>) {
  Object.assign(process.env, values);
}

function unset(...names: string[]) {
  for (const name of names) delete env[name];
}

afterEach(() => {
  unset("NODE_ENV", "BETTER_AUTH_SECRET", "ENCRYPTION_KEY", "BASE_URL");
  for (const name of ["NODE_ENV", "BETTER_AUTH_SECRET", "ENCRYPTION_KEY", "BASE_URL"] as const) {
    const value = original[name];
    if (value !== undefined) set({ [name]: value });
  }
  resetEnvCache();
});

describe("environment", () => {
  it("refuses to boot in production without real secrets", () => {
    set({ NODE_ENV: "production" });
    unset("BETTER_AUTH_SECRET", "ENCRYPTION_KEY");
    resetEnvCache();

    expect(() => loadEnv()).toThrow(/BETTER_AUTH_SECRET/);
  });

  it("rejects a short production secret", () => {
    set({ NODE_ENV: "production", BETTER_AUTH_SECRET: "short", ENCRYPTION_KEY: "also-short" });
    resetEnvCache();

    expect(() => loadEnv()).toThrow(/at least 32/);
  });

  it("falls back to an ephemeral secret outside production", () => {
    set({ NODE_ENV: "development" });
    unset("BETTER_AUTH_SECRET", "ENCRYPTION_KEY");
    resetEnvCache();

    const loaded = loadEnv();
    expect(loaded.authSecret).toHaveLength(64);
    expect(loaded.encryptionKey).toHaveLength(64);
  });

  it("always trusts its own base URL", () => {
    set({
      BASE_URL: "https://requester.example.test",
      TRUSTED_ORIGINS: "https://other.example.test",
    });
    resetEnvCache();

    const loaded = loadEnv();
    expect(loaded.trustedOrigins).toContain("https://requester.example.test");
    expect(loaded.trustedOrigins).toContain("https://other.example.test");
  });

  it("rejects a malformed base URL", () => {
    set({ BASE_URL: "not-a-url" });
    resetEnvCache();
    expect(() => loadEnv()).toThrow();
  });
});