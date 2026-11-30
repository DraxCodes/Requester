import { describe, expect, it } from "vitest";
import { availabilityLabel, availabilityName, availabilitySourcesLine } from "@/lib/library";
import { mediaCheckLine, mediaSyncLine, mediaTestMessage } from "@/server/library";
import type { MediaServerSummary } from "@/server/library";

/**
 * The words the Plex block and the poster tag use.
 *
 * They are server-computed so a client cannot turn a past sync into a present
 * claim, and so a token cannot reach a sentence by accident.
 */

const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);

function summary(extra: Partial<MediaServerSummary> = {}): MediaServerSummary {
  return {
    id: "plex-1",
    kind: "plex",
    label: "Plex",
    baseUrl: "http://plex.test:32400",
    maskedSecret: "••••1234",
    readable: true,
    lastSyncedAt: null,
    lastSyncError: null,
    itemCount: 0,
    episodeCount: 0,
    historySyncedAt: null,
    historyError: null,
    playCount: 0,
    updatedAt: new Date(NOW),
    ...extra,
  };
}

describe("the sync line", () => {
  it("says nothing when Plex is not configured", () => {
    expect(mediaSyncLine(null, NOW)).toBeNull();
  });

  it("says Not synced yet before the first snapshot", () => {
    expect(mediaSyncLine(summary(), NOW)).toBe("Not synced yet");
  });

  it("reports a past sync and the inventory", () => {
    const line = mediaSyncLine(
      summary({ lastSyncedAt: new Date(NOW - 2 * 60_000), itemCount: 1_234 }),
      NOW,
    );
    expect(line).toBe("Last synced 2 minutes ago · 1,234 titles");
  });

  it("reports the episode inventory beside the titles", () => {
    const line = mediaSyncLine(
      summary({
        lastSyncedAt: new Date(NOW - 2 * 60_000),
        itemCount: 42,
        episodeCount: 1_234,
      }),
      NOW,
    );
    expect(line).toBe("Last synced 2 minutes ago · 42 titles · 1,234 episodes");
  });

  it("names a single episode as one episode", () => {
    const line = mediaSyncLine(
      summary({ lastSyncedAt: new Date(NOW - 2 * 60_000), itemCount: 1, episodeCount: 1 }),
      NOW,
    );
    expect(line).toBe("Last synced 2 minutes ago · 1 title · 1 episode");
  });

  it("keeps both facts when a sync failed over an older snapshot", () => {
    const line = mediaSyncLine(
      summary({
        lastSyncedAt: new Date(NOW - 60 * 60_000),
        lastSyncError: "unreachable",
        itemCount: 3,
      }),
      NOW,
    );
    expect(line).toBe("Couldn’t reach Plex. Showing the last synced library.");
  });

  it("does not claim a library when the first sync failed", () => {
    expect(mediaSyncLine(summary({ lastSyncError: "refused" }), NOW)).toBe(
      "Couldn’t reach Plex. Nothing has been synced yet.",
    );
  });
});

describe("the check line", () => {
  it("is absent before a row exists and past-tense after a test", () => {
    expect(mediaCheckLine(null, { ok: true, at: NOW }, NOW)).toBeNull();
    expect(mediaCheckLine(summary(), null, NOW)).toBe("Not tested yet");
    expect(mediaCheckLine(summary(), { ok: true, at: NOW - 2 * 60_000 }, NOW)).toBe(
      "Last check passed · 2 minutes ago",
    );
    expect(mediaCheckLine(summary(), { ok: false, at: NOW - 60 * 60_000 }, NOW)).toBe(
      "Last check failed · 1 hour ago",
    );
  });
});

describe("the test sentence", () => {
  it("names the library count on success", () => {
    expect(mediaTestMessage({ ok: true, sections: 1, attempted: true })).toBe(
      "Plex answered. One library can be read.",
    );
    expect(mediaTestMessage({ ok: true, sections: 3, attempted: true })).toBe(
      "Plex answered. 3 libraries can be read.",
    );
  });

  it("never prints anything a token could be mistaken for", () => {
    const messages = (["unconfigured", "unreachable", "refused", "notfound", "rejected"] as const).map(
      (failure) => mediaTestMessage({ ok: false, failure, attempted: true }),
    );
    for (const message of messages) {
      expect(message).not.toContain("plex-token");
      expect(message).not.toContain("X-Plex-Token");
    }
  });
});

describe("the poster tag's words", () => {
  it("names one source, summarises two, and is silent for none", () => {
    expect(availabilityLabel([])).toBeNull();
    expect(availabilityLabel(["plex"])).toBe("On Plex");
    expect(availabilityLabel(["plex", "jellyfin"])).toBe("Available");
    expect(availabilityName(["plex"])).toBe("on Plex");
    expect(availabilityName(["plex", "jellyfin"])).toBe("on Plex and Jellyfin");
    expect(availabilitySourcesLine(["plex", "jellyfin"])).toBe("On Plex and Jellyfin");
  });
});