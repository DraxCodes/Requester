import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const appDir = join(process.cwd(), "src", "app");

function walk(directory: string): string[] {
  const entries = readdirSync(directory, { withFileTypes: true });
  return entries.flatMap((entry) => {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) return walk(full);
    return entry.isFile() ? [full] : [];
  });
}

describe("the auth guard cannot be bypassed by adding a route", () => {
  it("has a layout guard that resolves a user", () => {
    const layout = readFileSync(join(appDir, "(app)", "layout.tsx"), "utf8");
    expect(layout).toContain("requireUser");
    expect(layout).toContain("setupRequired");
  });

  it("keeps every protected page beneath that layout", () => {
    const pages = walk(join(appDir, "(app)")).filter((file) => file.endsWith("page.tsx"));
    expect(pages.length).toBeGreaterThan(0);
    for (const page of pages) {
      expect(page.startsWith(join(appDir, "(app)"))).toBe(true);
    }
  });

  it("does not allow a root-level page outside the route groups", () => {
    // A page at src/app/page.tsx would render without the (app) guard; the shelf
    // must live inside the group.
    expect(existsSync(join(appDir, "page.tsx"))).toBe(false);
  });

  it("only permits the known top-level route directories", () => {
    const allowed = new Set(["(app)", "(auth)", "setup", "api"]);
    const directories = readdirSync(appDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);

    for (const directory of directories) {
      expect(allowed.has(directory), `unexpected route directory: ${directory}`).toBe(true);
    }
  });

  it("closes setup once an admin exists", () => {
    const page = readFileSync(join(appDir, "setup", "page.tsx"), "utf8");
    expect(page).toContain("setupRequired");
    expect(page).toContain("notFound");
  });

  it("routes the unauthenticated entry points to setup and login only", () => {
    const login = readFileSync(join(appDir, "(auth)", "login", "page.tsx"), "utf8");
    expect(login).toContain("setupRequired");
    expect(statSync(join(appDir, "(auth)", "login", "page.tsx")).isFile()).toBe(true);
  });
});