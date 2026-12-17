import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { encryptSecret } from "@/server/crypto";
import { getDb, getSqlite } from "@/server/db";
import { appSetting, integration, mediaCache, shelf } from "@/server/db/schema";
import { getRow } from "@/server/metadata";
import {
  checkLine,
  clearCheckStamp,
  clearTmdbCredential,
  detectCredentialShape,
  getTmdbCredentialSummary,
  listIntegrations,
  readCheckStamp,
  readIntegrationSecret,
  readTmdbCredential,
  relativeTime,
  removeIntegration,
  saveIntegration,
  saveTmdbCredential,
  testIntegration,
  testTmdbCredential,
  testUsedStoredRow,
  writeCheckStamp,
} from "@/server/settings";
import { saveStoredDefaults, storedDefaults } from "@/server/arr";

/**
 * Evidence items 14 and 15: a key stored through the app leaves ciphertext in
 * the database, and only a masked last-4 ever crosses the wire.
 */

const V3_KEY = "0123456789abcdef0123456789abcdef";
const V4_TOKEN = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmYWtlIn0.c2lnbmF0dXJl";
const ARR_KEY = "radarr-key-1234567890abcd";

function dbBytes(): string {
  // Fold the WAL into the main file first, or a recent write is not there yet.
  getSqlite().pragma("wal_checkpoint(FULL)");
  return readFileSync(process.env.DATABASE_PATH as string, "utf8");
}

beforeEach(() => {
  const db = getDb();
  db.delete(appSetting).run();
  db.delete(integration).run();
  db.delete(shelf).run();
  db.delete(mediaCache).run();
  delete process.env.TMDB_API_KEY;
});

describe("the TMDB credential", () => {
  it("tells the two shapes apart and rejects everything else", () => {
    expect(detectCredentialShape(V3_KEY)).toBe("key");
    expect(detectCredentialShape(V4_TOKEN)).toBe("bearer");
    expect(detectCredentialShape(V3_KEY.slice(0, 31))).toBeNull();
    expect(detectCredentialShape("not-a-key")).toBeNull();
    expect(detectCredentialShape("")).toBeNull();
  });

  it("stores ciphertext and shows only the last four", () => {
    expect(saveTmdbCredential(V3_KEY)).toEqual({ ok: true });

    const summary = getTmdbCredentialSummary();
    expect(summary).toMatchObject({
      configured: true,
      kind: "key",
      masked: "••••cdef",
      source: "settings",
    });
    expect(JSON.stringify(summary)).not.toContain(V3_KEY);

    const stored = getDb().select().from(appSetting).all();
    const credential = stored.find((row) => row.key === "tmdb.credential");
    expect(credential?.value.startsWith("v1.")).toBe(true);
    expect(credential?.value).not.toContain(V3_KEY);

    expect(dbBytes()).not.toContain(V3_KEY);
    expect(readTmdbCredential()?.value).toBe(V3_KEY);
  });

  it("accepts the v4 JWT shape", () => {
    expect(saveTmdbCredential(V4_TOKEN)).toEqual({ ok: true });
    const summary = getTmdbCredentialSummary();
    expect(summary.kind).toBe("bearer");
    expect(summary.masked).toBe(`••••${V4_TOKEN.slice(-4)}`);
  });

  it("refuses a value that is neither shape", () => {
    const result = saveTmdbCredential("hello");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("v4 read access token");
  });

  it("falls back to TMDB_API_KEY when nothing is stored", () => {
    process.env.TMDB_API_KEY = V3_KEY;
    expect(getTmdbCredentialSummary()).toMatchObject({ configured: true, source: "environment" });

    // A stored value wins: the UI is the normal home, the environment is a
    // fallback for a machine with nobody signed in.
    saveTmdbCredential(V4_TOKEN);
    expect(getTmdbCredentialSummary()).toMatchObject({ source: "settings", kind: "bearer", readable: true });
  });

  it("surfaces an unreadable stored TMDB key instead of claiming it is not set", () => {
    const encryptedWithOldKey = encryptSecret(V3_KEY, "old-encryption-key-0123456789abcdef012345");
    getDb()
      .insert(appSetting)
      .values({ key: "tmdb.credential", value: encryptedWithOldKey, updatedAt: new Date() })
      .run();

    expect(getTmdbCredentialSummary()).toMatchObject({
      configured: true,
      masked: "unreadable",
      source: "settings",
      readable: false,
    });

    clearTmdbCredential();
    expect(getTmdbCredentialSummary()).toMatchObject({
      configured: false,
      readable: true,
      source: null,
    });
  });

  it("tests a TMDB credential against /configuration without logging the key", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    const okResult = await testTmdbCredential(V4_TOKEN, fetchMock);

    expect(okResult).toEqual({ ok: true, message: "TMDB answered. The key works.", attempted: true });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/configuration");
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${V4_TOKEN}`);

    const bad = await testTmdbCredential("invalid", vi.fn());
    expect(bad).toMatchObject({ ok: false, attempted: false });
  });
});

describe("integrations", () => {
  it("stores the API key encrypted and never returns it", () => {
    const saved = saveIntegration({
      type: "radarr",
      label: "Radarr",
      baseUrl: "http://192.168.1.20:7878/",
      secret: ARR_KEY,
    });
    expect(saved).toEqual({ ok: true });

    const rows = listIntegrations();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: "radarr",
      baseUrl: "http://192.168.1.20:7878",
      maskedSecret: "••••abcd",
      readable: true,
    });
    expect(JSON.stringify(rows)).not.toContain(ARR_KEY);
    expect(dbBytes()).not.toContain(ARR_KEY);
    expect(readIntegrationSecret("radarr")).toBe(ARR_KEY);
  });

  it("keeps the stored key when the field is submitted blank", () => {
    saveIntegration({ type: "sonarr", label: "Sonarr", baseUrl: "http://sonarr:8989", secret: ARR_KEY });
    saveIntegration({ type: "sonarr", label: "Sonarr 4K", baseUrl: "http://sonarr-4k:8989", secret: "" });

    const row = listIntegrations()[0];
    expect(row?.label).toBe("Sonarr 4K");
    expect(readIntegrationSecret("sonarr")).toBe(ARR_KEY);
  });

  it("rejects an address that is not a plain http(s) base URL", () => {
    for (const baseUrl of [
      "ftp://192.168.1.20:7878",
      "http://user:password@192.168.1.20:7878",
      "http://192.168.1.20:7878/?apikey=x",
      "not a url",
    ]) {
      const result = saveIntegration({ type: "radarr", label: "Radarr", baseUrl, secret: ARR_KEY });
      expect(result.ok, baseUrl).toBe(false);
    }
  });

  it("needs a key the first time", () => {
    const result = saveIntegration({ type: "radarr", label: "Radarr", baseUrl: "http://radarr:7878", secret: "" });
    expect(result.ok).toBe(false);
  });

  it("requires a new key when the stored key cannot be decrypted", () => {
    saveIntegration({ type: "radarr", label: "Radarr", baseUrl: "http://radarr:7878", secret: ARR_KEY });
    getDb()
      .update(integration)
      .set({ secretEnc: encryptSecret(ARR_KEY, "different-encryption-key-0123456789abcdef") })
      .where(eq(integration.type, "radarr"))
      .run();

    const blocked = saveIntegration({
      type: "radarr",
      label: "Radarr",
      baseUrl: "http://radarr:7878",
      secret: "",
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error).toContain("ENCRYPTION_KEY");
  });

  it("clears stale qualityProfileId and rootFolder defaults when baseUrl changes", () => {
    saveIntegration({ type: "radarr", label: "Radarr", baseUrl: "http://radarr:7878", secret: ARR_KEY });
    saveStoredDefaults("radarr", { qualityProfileId: 4, rootFolder: "/movies" });
    expect(storedDefaults("radarr")).toEqual({ qualityProfileId: 4, rootFolder: "/movies" });

    // Changing only the label preserves defaults.
    saveIntegration({ type: "radarr", label: "Radarr HD", baseUrl: "http://radarr:7878/", secret: "" });
    expect(storedDefaults("radarr")).toEqual({ qualityProfileId: 4, rootFolder: "/movies" });

    // Changing the baseUrl clears stale defaults.
    saveIntegration({ type: "radarr", label: "Radarr 4K", baseUrl: "http://radarr-4k:7878", secret: "" });
    expect(storedDefaults("radarr")).toBeNull();
  });

  it("removes an integration row and clears its check stamp", () => {
    saveIntegration({ type: "sonarr", label: "Sonarr", baseUrl: "http://sonarr:8989", secret: ARR_KEY });
    writeCheckStamp("sonarr", { ok: true, version: "4.0.0" });

    expect(removeIntegration("sonarr")).toBe(true);
    expect(listIntegrations()).toHaveLength(0);
    expect(readCheckStamp("sonarr")).toBeNull();
  });
});

describe("the connection test", () => {
  const input = { type: "radarr" as const, baseUrl: "http://radarr:7878", secret: ARR_KEY };

  it("says the key works when Radarr answers", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ version: "5.2.6" }), { status: 200 }));

    const result = await testIntegration(input, fetchMock);

    expect(result.ok).toBe(true);
    expect(result.attempted).toBe(true);
    expect(result.message).toBe("Radarr answered (v5.2.6). The API key works.");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://radarr:7878/api/v3/system/status");
    expect((init.headers as Record<string, string>)["X-Api-Key"]).toBe(ARR_KEY);
    expect(init.redirect).toBe("error");
    expect(result.message).not.toContain(ARR_KEY);
  });

  it("distinguishes a rejected key, a wrong port, and an unreachable host", async () => {
    const rejected = await testIntegration(
      input,
      vi.fn().mockResolvedValue(new Response("", { status: 401 })),
    );
    expect(rejected.message).toContain("rejected that API key");

    const wrongPort = await testIntegration(
      input,
      vi.fn().mockResolvedValue(new Response("", { status: 404 })),
    );
    expect(wrongPort.message).toContain("not with a Radarr API");

    const unreachable = await testIntegration(input, vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    expect(unreachable.message).toContain("Couldn't reach");
    expect(unreachable.message).not.toContain(ARR_KEY);
    expect([rejected.attempted, wrongPort.attempted, unreachable.attempted]).toEqual([true, true, true]);
  });

  it("asks for a key before it tries", async () => {
    const fetchMock = vi.fn();
    const result = await testIntegration(
      { type: "sonarr", baseUrl: "http://sonarr:8989" },
      fetchMock,
    );
    expect(result.ok).toBe(false);
    expect(result.message).toContain("Paste the Sonarr API key first");
    expect(result.attempted).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not claim an attempt for an address it refused", async () => {
    const fetchMock = vi.fn();
    const result = await testIntegration(
      { type: "radarr", baseUrl: "ftp://radarr", secret: ARR_KEY },
      fetchMock,
    );

    expect(result.ok).toBe(false);
    expect(result.attempted).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses to send a stored key to a different baseUrl when secret is blank", async () => {
    saveIntegration({ type: "radarr", label: "Radarr", baseUrl: "http://radarr:7878", secret: ARR_KEY });

    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ version: "5.2.6" }), { status: 200 }));
    const blocked = await testIntegration(
      { type: "radarr", baseUrl: "http://attacker.example:7878", secret: "" },
      fetchMock,
    );

    expect(blocked.ok).toBe(false);
    expect(blocked.attempted).toBe(false);
    expect(blocked.message).toContain("new address");
    expect(fetchMock).not.toHaveBeenCalled();

    // Matching normalized baseUrl still uses the stored key.
    const sameHost = await testIntegration(
      { type: "radarr", baseUrl: "http://radarr:7878/", secret: "" },
      fetchMock,
    );
    expect(sameHost.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("the connection-check stamp", () => {
  const at = Date.UTC(2026, 10, 19, 12, 0, 0);

  it("writes a past-tense line, with the version when one answered", () => {
    writeCheckStamp("radarr", { ok: true, version: "5.2.6" }, at);
    expect(readCheckStamp("radarr")).toEqual({ ok: true, version: "5.2.6", at });

    expect(checkLine(readCheckStamp("radarr"), true, at + 4 * 60_000)).toBe(
      "Last check passed · v5.2.6 · 4 minutes ago",
    );
  });

  it("keeps a failure to the fact and the time, never a present claim", () => {
    writeCheckStamp("sonarr", { ok: false, version: "ignored" }, at);
    expect(checkLine(readCheckStamp("sonarr"), true, at + 2 * 3_600_000)).toBe(
      "Last check failed · 2 hours ago",
    );
  });

  it("distinguishes untested, unconfigured and stamped", () => {
    expect(checkLine(null, false, at)).toBeNull();
    expect(checkLine(null, true, at)).toBe("Not tested yet");
  });

  it("formats relative time at its boundaries", () => {
    expect(relativeTime(at, at + 59_000)).toBe("just now");
    expect(relativeTime(at, at + 61_000)).toBe("1 minute ago");
    expect(relativeTime(at, at + 3_600_000)).toBe("1 hour ago");
    expect(relativeTime(at, at + 2 * 86_400_000)).toBe("2 days ago");
  });

  it("is cleared by the save that replaces the row it described", () => {
    saveIntegration({ type: "radarr", label: "Radarr", baseUrl: "http://radarr:7878", secret: ARR_KEY });
    writeCheckStamp("radarr", { ok: true, version: "5.2.6" }, at);
    expect(readCheckStamp("radarr")).not.toBeNull();

    saveIntegration({ type: "radarr", label: "Radarr", baseUrl: "http://radarr:7878", secret: "new-key-1234567890" });
    expect(readCheckStamp("radarr")).toBeNull();

    clearCheckStamp("radarr");
  });

  it("stamps only a test that used the stored row", () => {
    const storedBaseUrl = "http://radarr:7878";

    expect(testUsedStoredRow({ secret: "", baseUrl: "http://radarr:7878/", storedBaseUrl })).toBe(true);
    // A typed key is a rehearsal, even against the saved address.
    expect(testUsedStoredRow({ secret: "typed", baseUrl: storedBaseUrl, storedBaseUrl })).toBe(false);
    // A typed address is a rehearsal, even with a blank key.
    expect(testUsedStoredRow({ secret: "", baseUrl: "http://other:7878", storedBaseUrl })).toBe(false);
    expect(testUsedStoredRow({ secret: "", baseUrl: storedBaseUrl, storedBaseUrl: null })).toBe(false);
  });

  it("ignores a malformed row instead of failing the page", () => {
    getDb()
      .insert(appSetting)
      .values({ key: "arr.check.radarr", value: "not json", updatedAt: new Date() })
      .run();
    expect(readCheckStamp("radarr")).toBeNull();
    expect(checkLine(readCheckStamp("radarr"), true, at)).toBe("Not tested yet");
  });
});

/**
 * The second half of evidence item 14: "the key does not appear in any log line".
 * The DB half is covered above; this captures what the app actually writes to
 * stderr over a save, a read, a failed connection test and a failed TMDB fetch.
 * The TMDB path is the one that matters — a v3 key travels in the query string,
 * so the log must carry the reason and never the URL it was built from.
 */
describe("the log lines", () => {
  it("never carry a key, over a save, a test and a failed fetch", async () => {
    const written: string[] = [];
    const originalWrite = process.stderr.write;
    process.stderr.write = ((chunk: unknown) => {
      written.push(String(chunk));
      return true;
    }) as typeof process.stderr.write;

    try {
      expect(saveTmdbCredential(V3_KEY)).toEqual({ ok: true });
      expect(
        saveIntegration({
          type: "radarr",
          label: "Radarr",
          baseUrl: "http://radarr:7878",
          secret: ARR_KEY,
        }),
      ).toEqual({ ok: true });

      getTmdbCredentialSummary();
      listIntegrations();

      await testIntegration(
        { type: "radarr", baseUrl: "http://radarr:7878", secret: ARR_KEY },
        vi.fn().mockRejectedValue(new TypeError("fetch failed")),
      );

      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
      const result = await getRow("trending-week", { force: true });
      expect(result.state).toBe("error");
    } finally {
      vi.unstubAllGlobals();
      process.stderr.write = originalWrite;
    }

    const log = written.join("");
    expect(log).toContain("TMDB fetch failed");
    expect(log).not.toContain(V3_KEY);
    expect(log).not.toContain(ARR_KEY);
  });
});