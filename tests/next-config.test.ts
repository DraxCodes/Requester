import { afterEach, describe, expect, it } from "vitest";
import nextConfig from "../next.config";

const env = process.env as Record<string, string | undefined>;
const originalNodeEnv = env.NODE_ENV;

afterEach(() => {
  if (originalNodeEnv === undefined) delete env.NODE_ENV;
  else env.NODE_ENV = originalNodeEnv;
});

describe("next.config security headers", () => {
  it("applies security headers to /(.*) and omits unsafe-eval in production", async () => {
    env.NODE_ENV = "production";
    const rules = await nextConfig.headers?.();
    expect(rules).toHaveLength(1);
    expect(rules?.[0]?.source).toBe("/(.*)");

    const byKey = new Map(rules?.[0]?.headers.map((h) => [h.key, h.value]));
    expect(byKey.get("X-Content-Type-Options")).toBe("nosniff");
    expect(byKey.get("X-Frame-Options")).toBe("DENY");
    expect(byKey.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(byKey.get("Permissions-Policy")).toBe("camera=(), microphone=(), geolocation=()");

    const csp = byKey.get("Content-Security-Policy") ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("frame-src https://www.youtube-nocookie.com");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it("includes unsafe-eval outside production for Next.js HMR", async () => {
    env.NODE_ENV = "development";
    const rules = await nextConfig.headers?.();
    const byKey = new Map(rules?.[0]?.headers.map((h) => [h.key, h.value]));
    expect(byKey.get("Content-Security-Policy")).toContain("'unsafe-eval'");
  });
});
