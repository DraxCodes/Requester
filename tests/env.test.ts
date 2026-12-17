import { afterEach, describe, expect, it, vi } from "vitest";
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
  unset("NODE_ENV", "BETTER_AUTH_SECRET", "ENCRYPTION_KEY", "BASE_URL", "TRUSTED_ORIGINS");
  for (const name of ["NODE_ENV", "BETTER_AUTH_SECRET", "ENCRYPTION_KEY", "BASE_URL", "TRUSTED_ORIGINS"] as const) {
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

  it("trims secrets and treats whitespace-only strings as unset", () => {
    set({
      NODE_ENV: "production",
      BETTER_AUTH_SECRET: "   ",
      ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef",
    });
    resetEnvCache();
    expect(() => loadEnv()).toThrow(/BETTER_AUTH_SECRET/);

    set({
      NODE_ENV: "production",
      BETTER_AUTH_SECRET: "  short-secret  ",
      ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef",
    });
    resetEnvCache();
    expect(() => loadEnv()).toThrow(/at least 32/);

    set({
      NODE_ENV: "development",
      BETTER_AUTH_SECRET: "   ",
      ENCRYPTION_KEY: "   ",
    });
    resetEnvCache();
    const devLoaded = loadEnv();
    expect(devLoaded.authSecret).toHaveLength(64);
    expect(devLoaded.encryptionKey).toHaveLength(64);
  });

  it("strips trailing slashes from BASE_URL and normalizes/validates TRUSTED_ORIGINS", () => {
    set({
      BASE_URL: "  https://requester.example.test///  ",
      TRUSTED_ORIGINS: " https://other.example.test/ , http://192.168.1.20:3000/ ",
    });
    resetEnvCache();

    const loaded = loadEnv();
    expect(loaded.baseUrl).toBe("https://requester.example.test");
    expect(loaded.trustedOrigins).toEqual([
      "https://requester.example.test",
      "https://other.example.test",
      "http://192.168.1.20:3000",
    ]);

    set({ TRUSTED_ORIGINS: "not-a-url" });
    resetEnvCache();
    expect(() => loadEnv()).toThrow(/TRUSTED_ORIGINS/);
  });

  it("logs ephemeral warnings for both unset secrets and caches on globalThis", () => {
    set({ NODE_ENV: "development" });
    unset("BETTER_AUTH_SECRET", "ENCRYPTION_KEY");
    resetEnvCache();

    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const first = loadEnv();
      const second = loadEnv();
      expect(second).toBe(first);
      expect(second.authSecret).toBe(first.authSecret);
      expect(second.encryptionKey).toBe(first.encryptionKey);
    } finally {
      const written = (stderr.mock.calls as unknown[][]).map((call) => String(call[0])).join("");
      stderr.mockRestore();
      expect(written).toContain("BETTER_AUTH_SECRET");
      expect(written).toContain("ENCRYPTION_KEY");
    }
  });
});