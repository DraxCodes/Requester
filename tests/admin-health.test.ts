import { describe, expect, it } from "vitest";
import { healthFor, type HealthVerdict } from "@/server/admin/health";
import type { IntegrationType } from "@/lib/integration";
import type { CheckStamp } from "@/server/settings";

/**
 * The verdict is a small policy with an order, and the order is the whole
 * point: a failed check must outrank a stale schema, and "healthy" must be
 * unreachable while anything is missing or untested. Each branch is pinned here
 * rather than only in a screenshot.
 */

const stamp = (ok: boolean): CheckStamp => ({ ok, version: ok ? "5.2.6" : null, at: 0 });

const allConfigured: IntegrationType[] = ["radarr", "sonarr"];

function call(
  overrides: Partial<Parameters<typeof healthFor>[0]> = {},
): HealthVerdict {
  return healthFor({
    tmdbConfigured: true,
    configured: allConfigured,
    stamps: { radarr: stamp(true), sonarr: stamp(true) },
    schemaCurrent: true,
    ...overrides,
  });
}

describe("healthFor", () => {
  it("names everything missing on a fresh instance, TMDB first", () => {
    const verdict = call({ tmdbConfigured: false, configured: [], stamps: { radarr: null, sonarr: null } });

    expect(verdict.tone).toBe("muted");
    expect(verdict.line).toBe("Not configured yet — TMDB, Radarr and Sonarr aren’t set up.");
    expect(verdict.href).toBe("/settings/integrations");
  });

  it("puts a failed check ahead of a stale schema and a missing key", () => {
    const verdict = call({
      configured: ["radarr"],
      stamps: { radarr: stamp(false), sonarr: null },
      schemaCurrent: false,
      tmdbConfigured: false,
    });

    expect(verdict.tone).toBe("danger");
    expect(verdict.line).toBe("Needs attention — Radarr’s last check failed.");
  });

  it("pluralises two failed checks without losing the names", () => {
    const verdict = call({ stamps: { radarr: stamp(false), sonarr: stamp(false) } });

    expect(verdict.line).toBe("Needs attention — last checks failed for Radarr and Sonarr.");
  });

  it("reports the schema on its own when no check has failed", () => {
    const verdict = call({ schemaCurrent: false });

    expect(verdict.tone).toBe("danger");
    expect(verdict.line).toContain("Needs attention — the database schema is behind");
    expect(verdict.href).toBe("#instance");
  });

  it("says configured-but-untested rather than healthy", () => {
    const verdict = call({ stamps: { radarr: null, sonarr: stamp(true) } });

    expect(verdict.tone).toBe("muted");
    expect(verdict.line).toBe("Configured — Radarr hasn’t been tested yet.");
  });

  it("is healthy only when nothing is missing, untested or failed", () => {
    const verdict = call();

    expect(verdict.tone).toBe("success");
    expect(verdict.line).toBe("Healthy — both apps configured and last checks passed.");
    expect(verdict.href).toBe("/settings/integrations");
    expect(verdict.linkLabel).toBe("Open integrations");
  });

  it("treats unreadable secrets as danger instead of healthy", () => {
    const verdict = call({ unreadable: ["TMDB"] });

    expect(verdict.tone).toBe("danger");
    expect(verdict.line).toContain("TMDB");
    expect(verdict.line).toContain("ENCRYPTION_KEY");
    expect(verdict.href).toBe("/settings/integrations");
  });

  it("reports a failed Plex check instead of claiming healthy", () => {
    const verdict = call({
      plex: {
        configured: true,
        readable: true,
        check: { ok: false, at: 0 },
        lastSyncedAt: new Date(0),
        lastSyncError: null,
      },
    });

    expect(verdict.tone).toBe("danger");
    expect(verdict.line).toBe("Needs attention — Plex’s last check failed.");
  });

  it("reports a failed Plex sync when no check stamp exists", () => {
    const verdict = call({
      plex: {
        configured: true,
        readable: true,
        check: null,
        lastSyncedAt: null,
        lastSyncError: "unreachable",
      },
    });

    expect(verdict.tone).toBe("danger");
    expect(verdict.line).toBe("Needs attention — Plex’s last check failed.");
  });

  it("treats synced Plex with no check stamp as healthy", () => {
    const verdict = call({
      plex: {
        configured: true,
        readable: true,
        check: null,
        lastSyncedAt: new Date(0),
        lastSyncError: null,
      },
    });

    expect(verdict.tone).toBe("success");
    expect(verdict.line).toBe("Healthy — both apps configured and last checks passed.");
  });

  it("reports configured Plex with no check and no sync as untested", () => {
    const verdict = call({
      plex: {
        configured: true,
        readable: true,
        check: null,
        lastSyncedAt: null,
        lastSyncError: null,
      },
    });

    expect(verdict.tone).toBe("muted");
    expect(verdict.line).toBe("Configured — Plex hasn’t been tested yet.");
  });

  it("never says Connected in any branch", () => {
    const lines = [
      call().line,
      call({ schemaCurrent: false }).line,
      call({ tmdbConfigured: false }).line,
      call({ stamps: { radarr: null, sonarr: null } }).line,
      call({ stamps: { radarr: stamp(false), sonarr: stamp(true) } }).line,
      call({
        plex: {
          configured: true,
          readable: true,
          check: { ok: false, at: 0 },
          lastSyncedAt: null,
          lastSyncError: null,
        },
      }).line,
    ];

    expect(lines.some((line) => line.includes("Connected"))).toBe(false);
  });
});