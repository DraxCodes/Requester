import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/server/db";
import { appSetting } from "@/server/db/schema";
import { writeSetting } from "@/server/settings/store";
import {
  checkForUpdate,
  compareVersions,
  manifestUrlProblem,
  parseVersion,
  readUpdateStamp,
  resolveUpdate,
  writeUpdateStamp,
} from "@/server/update";

/**
 * Lane 4's honesty rules, as tests.
 *
 * The row may say "up to date" only when a check ran and the comparison was
 * possible; the stamp may describe only the feed it was written against; and a
 * failure must replace a previous success rather than leaving a stale claim.
 */

const SOURCE = "https://updates.requester.test/latest.json";
const NOW = 1_800_000_000_000;
const HOUR = 60 * 60_000;

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function okFetch(version: string, calls: RequestInit[] = []) {
  return vi.fn(async (_url: string, init?: RequestInit) => {
    calls.push(init ?? {});
    return json({ version });
  });
}

beforeEach(() => {
  getDb().delete(appSetting).run();
});

describe("version comparison", () => {
  it("compares numeric segments and treats missing ones as zero", () => {
    expect(compareVersions("1.0.0", "1.0.1")).toBe(-1);
    expect(compareVersions("1.10", "1.9")).toBe(1);
    expect(compareVersions("2", "1.99.99")).toBe(1);
    expect(compareVersions("1.0", "1.0.0")).toBe(0);
    expect(compareVersions("v1.2.3", "1.2.3")).toBe(0);
  });

  it("sorts a prerelease below its release", () => {
    expect(compareVersions("1.0.0-rc.1", "1.0.0")).toBe(-1);
    expect(compareVersions("1.0.0", "1.0.0-rc.1")).toBe(1);
    expect(compareVersions("1.0.0-alpha", "1.0.0-beta")).toBe(-1);
    expect(compareVersions("1.0.0-beta.10", "1.0.0-beta.2")).toBe(1);
    expect(compareVersions("1.0.0-1", "1.0.0-alpha")).toBe(-1);
    expect(compareVersions("1.0.0-alpha", "1.0.0-alpha.1")).toBe(-1);
  });

  it("refuses to compare what is not a version", () => {
    expect(parseVersion("dev")).toBeNull();
    expect(parseVersion("<img src=x onerror=alert(1)>")).toBeNull();
    expect(compareVersions("banana", "1.0.0")).toBeNull();
    expect(compareVersions("1.0.0", "")).toBeNull();
  });
});

describe("the manifest URL", () => {
  it("accepts https and loopback http only", () => {
    expect(manifestUrlProblem("https://example.test/update.json")).toBeNull();
    expect(manifestUrlProblem("http://127.0.0.1:9000/update.json")).toBeNull();
    expect(manifestUrlProblem("http://localhost:9000/update.json")).toBeNull();
    expect(manifestUrlProblem("http://example.test/update.json")).not.toBeNull();
    expect(manifestUrlProblem("ftp://example.test/update.json")).not.toBeNull();
    expect(manifestUrlProblem("not-a-url")).not.toBeNull();
  });
});

describe("the update row", () => {
  it("says no source is set, and fetches nothing", async () => {
    const fetchImpl = vi.fn();

    const view = await resolveUpdate({ manifestUrl: null, appVersion: "1.0.0", now: NOW, fetchImpl });

    expect(view).toMatchObject({
      state: "off",
      line: "Not checked: no update source is set.",
      canCheck: false,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses to compare a build with no version number, and fetches nothing", async () => {
    const fetchImpl = vi.fn();

    const view = await resolveUpdate({
      manifestUrl: SOURCE,
      appVersion: "local",
      now: NOW,
      fetchImpl,
    });

    expect(view).toMatchObject({
      state: "unversioned",
      line: "Not compared: this build has no version number.",
      canCheck: false,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("does not fetch an unusable address, and offers no button", async () => {
    const fetchImpl = vi.fn();

    const view = await resolveUpdate({
      manifestUrl: "http://example.test/update.json",
      appVersion: "1.0.0",
      now: NOW,
      fetchImpl,
    });

    expect(view).toMatchObject({ state: "bad-source", canCheck: false });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(readUpdateStamp("http://example.test/update.json")).toBeNull();
  });

  it("reports up to date after a successful check", async () => {
    const view = await resolveUpdate({
      manifestUrl: SOURCE,
      appVersion: "1.0.0",
      now: NOW,
      fetchImpl: okFetch("1.0.0"),
    });

    expect(view).toMatchObject({ state: "current", line: "Up to date · checked just now" });
  });

  it("names the feed version when it is newer", async () => {
    const view = await resolveUpdate({
      manifestUrl: SOURCE,
      appVersion: "1.0.0",
      now: NOW,
      fetchImpl: okFetch("v1.5.0"),
    });

    expect(view).toMatchObject({ state: "available", line: "v1.5.0 available · checked just now" });
  });

  it("says a local build is ahead instead of claiming up to date", async () => {
    const view = await resolveUpdate({
      manifestUrl: SOURCE,
      appVersion: "2.0.0",
      now: NOW,
      fetchImpl: okFetch("1.5.0"),
    });

    expect(view.state).toBe("ahead");
    expect(view.line).toContain("newer than the published release");
  });

  it("uses a fresh stamp without fetching again", async () => {
    writeUpdateStamp({ ok: true, latest: "1.0.0", at: NOW - 23 * HOUR, source: SOURCE });
    const fetchImpl = vi.fn();

    const view = await resolveUpdate({ manifestUrl: SOURCE, appVersion: "1.0.0", now: NOW, fetchImpl });

    expect(view.line).toBe("Up to date · checked 23 hours ago");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("checks once the stamp is a day old", async () => {
    writeUpdateStamp({ ok: true, latest: "1.0.0", at: NOW - 25 * HOUR, source: SOURCE });
    const fetchImpl = okFetch("1.2.0");

    const view = await resolveUpdate({ manifestUrl: SOURCE, appVersion: "1.0.0", now: NOW, fetchImpl });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(view.state).toBe("available");
  });

  it("ignores a stamp whose timestamp is not a finite number", async () => {
    // `1e999` parses to Infinity, and `typeof Infinity === "number"`. A stamp
    // like that must be treated as missing, not as infinitely fresh.
    writeSetting(
      "update.check",
      `{"ok":true,"latest":"1.0.0","at":1e999,"source":${JSON.stringify(SOURCE)}}`,
    );
    const fetchImpl = okFetch("1.2.0");

    const view = await resolveUpdate({ manifestUrl: SOURCE, appVersion: "1.0.0", now: NOW, fetchImpl });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(view.state).toBe("available");
  });

  it("does not let a stamp describe a different source", async () => {
    writeUpdateStamp({ ok: true, latest: "1.0.0", at: NOW - HOUR, source: "https://old.test/u.json" });
    const fetchImpl = okFetch("9.9.9");

    const view = await resolveUpdate({ manifestUrl: SOURCE, appVersion: "1.0.0", now: NOW, fetchImpl });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(readUpdateStamp(SOURCE)).toMatchObject({ latest: "9.9.9", source: SOURCE });
    expect(view.state).toBe("available");
  });

  it("bypasses the freshness window only when forced", async () => {
    writeUpdateStamp({ ok: true, latest: "1.0.0", at: NOW - HOUR, source: SOURCE });
    const fetchImpl = okFetch("1.1.0");

    const view = await resolveUpdate({
      manifestUrl: SOURCE,
      appVersion: "1.0.0",
      now: NOW,
      fetchImpl,
      force: true,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(view.state).toBe("available");
  });

  it("re-derives after an upgrade, without another check", async () => {
    writeUpdateStamp({ ok: true, latest: "1.5.0", at: NOW - HOUR, source: SOURCE });
    const fetchImpl = vi.fn();

    const view = await resolveUpdate({ manifestUrl: SOURCE, appVersion: "1.5.0", now: NOW, fetchImpl });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(view.state).toBe("current");
  });
});

describe("a check that fails", () => {
  it("stamps the failure and replaces a previous success", async () => {
    writeUpdateStamp({ ok: true, latest: "1.0.0", at: NOW - 2 * HOUR, source: SOURCE });

    const view = await resolveUpdate({
      manifestUrl: SOURCE,
      appVersion: "1.0.0",
      now: NOW,
      force: true,
      fetchImpl: vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    });

    expect(view).toMatchObject({
      state: "failed",
      line: "Last check failed: could not read the update source · just now",
    });
    expect(readUpdateStamp(SOURCE)).toMatchObject({ ok: false, latest: null });
  });

  it("does not retry inside the freshness window", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });

    await resolveUpdate({ manifestUrl: SOURCE, appVersion: "1.0.0", now: NOW, fetchImpl });
    await resolveUpdate({
      manifestUrl: SOURCE,
      appVersion: "1.0.0",
      now: NOW + HOUR,
      fetchImpl,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("treats a server error, non-JSON and an oversized body as one failure", async () => {
    const cases: Array<() => Response> = [
      () => new Response("nope", { status: 500 }),
      () => new Response("not json", { status: 200 }),
      () => new Response(`${JSON.stringify({ version: "1.0.0" })}${" ".repeat(5000)}`, { status: 200 }),
    ];

    for (const make of cases) {
      const fetchImpl = vi.fn(async () => make());
      const view = await resolveUpdate({ manifestUrl: SOURCE, appVersion: "1.0.0", now: NOW, fetchImpl });
      expect(view.state).toBe("failed");
      expect(readUpdateStamp(SOURCE)?.ok).toBe(false);
    }
  });

  it("refuses a version-shaped place for markup", async () => {
    const view = await resolveUpdate({
      manifestUrl: SOURCE,
      appVersion: "1.0.0",
      now: NOW,
      fetchImpl: okFetch("<img src=x onerror=alert(1)>"),
    });

    expect(view.state).toBe("failed");
    expect(view.line).not.toContain("<img");
    expect(readUpdateStamp(SOURCE)?.latest).toBeNull();
  });

  it("refuses a redirect instead of following it", async () => {
    const calls: RequestInit[] = [];
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      calls.push(init ?? {});
      return new Response(null, { status: 302, headers: { location: "http://127.0.0.1:1/" } });
    });

    const view = await resolveUpdate({ manifestUrl: SOURCE, appVersion: "1.0.0", now: NOW, fetchImpl });

    expect(view.state).toBe("failed");
    expect(calls[0]?.redirect).toBe("error");
    expect(calls[0]?.signal).toBeDefined();
  });
});

describe("writing only what ran", () => {
  it("writes nothing for an address it will not fetch", async () => {
    const stamp = await checkForUpdate({ url: "ftp://example.test/u.json", now: NOW });

    expect(stamp).toBeNull();
    expect(getDb().select().from(appSetting).all()).toHaveLength(0);
  });

  it("records the feed's version and the source, never a verdict", async () => {
    const stamp = await checkForUpdate({ url: SOURCE, now: NOW, fetchImpl: okFetch("1.4.0") });

    expect(stamp).toEqual({ ok: true, latest: "1.4.0", at: NOW, source: SOURCE });
    expect(JSON.stringify(readUpdateStamp(SOURCE))).not.toMatch(/available|current|ahead/);
  });
});