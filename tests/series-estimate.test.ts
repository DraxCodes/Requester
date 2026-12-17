import { describe, expect, it } from "vitest";
import {
  requestedEpisodeCount,
  sampledBytesPerMinute,
  seriesBytesPerMinute,
  type DraftSeason,
  type SeriesLibraryEntry,
} from "@/server/capacity/series";

/**
 * Series size, without a socket.
 *
 * The rules being pinned: a show is measured by its own files, shows of a very
 * different length are not evidence, and a scope that cannot be counted is
 * unknown rather than partly summed.
 */

const GB = 1024 ** 3;

const entry = (overrides: Partial<SeriesLibraryEntry> = {}): SeriesLibraryEntry => ({
  runtimeMinutes: 45,
  sizeOnDiskBytes: 10 * 10 * GB, // ten episodes of 10 GB
  episodeFileCount: 10,
  addedAt: Date.parse("2026-11-01T00:00:00Z"),
  ...overrides,
});

describe("seriesBytesPerMinute", () => {
  it("divides the average episode by the show's runtime", () => {
    // 10 GB an episode over 45 minutes is 227.5 MB a minute.
    expect(seriesBytesPerMinute(entry())).toBeCloseTo((10 * GB) / 45, 6);
  });

  it("is null for a show with nothing on disk", () => {
    expect(seriesBytesPerMinute(entry({ sizeOnDiskBytes: 0 }))).toBeNull();
    expect(seriesBytesPerMinute(entry({ episodeFileCount: 0 }))).toBeNull();
    expect(seriesBytesPerMinute(entry({ sizeOnDiskBytes: null }))).toBeNull();
  });

  it("is null without a runtime, because there is nothing to divide by", () => {
    expect(seriesBytesPerMinute(entry({ runtimeMinutes: null }))).toBeNull();
    expect(seriesBytesPerMinute(entry({ runtimeMinutes: 0 }))).toBeNull();
  });
});

describe("sampledBytesPerMinute", () => {
  it("takes the middle rate of comparable shows", () => {
    const entries = [
      entry({ sizeOnDiskBytes: 10 * 8 * GB }), // 8 GB an episode
      entry({ sizeOnDiskBytes: 10 * 10 * GB }), // 10 GB
      entry({ sizeOnDiskBytes: 10 * 14 * GB }), // 14 GB
    ];
    // Median of 8, 10 and 14 GB an episode, over 45 minutes.
    expect(sampledBytesPerMinute(entries, { runtimeMinutes: 45 })).toBeCloseTo((10 * GB) / 45, 6);
  });

  it("ignores shows that are not the same length", () => {
    const entries = [
      entry({ runtimeMinutes: 22, sizeOnDiskBytes: 10 * 100 * GB }), // sitcom, absurd rate
      entry({ runtimeMinutes: 45, sizeOnDiskBytes: 10 * 10 * GB }),
      entry({ runtimeMinutes: 90, sizeOnDiskBytes: 10 * 2 * GB }), // film-length
    ];
    expect(sampledBytesPerMinute(entries, { runtimeMinutes: 45 })).toBeCloseTo((10 * GB) / 45, 6);
  });

  it("uses the newest comparable shows, not all of them", () => {
    const old = entry({ sizeOnDiskBytes: 10 * 2 * GB, addedAt: Date.parse("2020-01-01T00:00:00Z") });
    const recent = entry({ sizeOnDiskBytes: 10 * 20 * GB, addedAt: Date.parse("2026-11-01T00:00:00Z") });
    expect(sampledBytesPerMinute([old, recent], { runtimeMinutes: 45, limit: 1 })).toBeCloseTo((20 * GB) / 45, 6);
  });

  it("is null when nothing comparable has files", () => {
    expect(sampledBytesPerMinute([], { runtimeMinutes: 45 })).toBeNull();
    expect(sampledBytesPerMinute([entry({ sizeOnDiskBytes: 0 })], { runtimeMinutes: 45 })).toBeNull();
    expect(sampledBytesPerMinute([entry()], { runtimeMinutes: null })).toBeNull();
  });
});

describe("requestedEpisodeCount", () => {
  const seasons: DraftSeason[] = [
    { seasonNumber: 0, totalEpisodeCount: 3, episodeCount: 3 },
    { seasonNumber: 1, totalEpisodeCount: 10, episodeCount: 10 },
    { seasonNumber: 2, totalEpisodeCount: 8, episodeCount: 6 },
  ];

  it("counts every season but the specials for a whole-series ask", () => {
    expect(requestedEpisodeCount(seasons, null)).toBe(18);
  });

  it("counts only the seasons asked for", () => {
    expect(requestedEpisodeCount(seasons, [1])).toBe(10);
    expect(requestedEpisodeCount(seasons, [1, 2])).toBe(18);
  });

  it("prefers the announced count over the aired one", () => {
    // Season 2 has aired 6 of an announced 8; asking for it asks for 8.
    expect(requestedEpisodeCount(seasons, [2])).toBe(8);
  });

  it("falls back to the aired count when nothing is announced", () => {
    expect(requestedEpisodeCount([{ seasonNumber: 1, totalEpisodeCount: null, episodeCount: 6 }], null)).toBe(6);
  });

  it("is null rather than a partial sum", () => {
    expect(
      requestedEpisodeCount([{ seasonNumber: 1, totalEpisodeCount: 10, episodeCount: 10 }, { seasonNumber: 2, totalEpisodeCount: null, episodeCount: null }], null),
    ).toBeNull();
  });

  it("includes specials when explicitly named in the scope", () => {
    expect(requestedEpisodeCount(seasons, [0])).toBe(3);
  });

  it("skips announced zero-episode seasons when other seasons have episodes", () => {
    expect(
      requestedEpisodeCount(
        [
          { seasonNumber: 1, totalEpisodeCount: 10, episodeCount: 10 },
          { seasonNumber: 2, totalEpisodeCount: 0, episodeCount: 0 },
        ],
        null,
      ),
    ).toBe(10);
  });

  it("is null when the scope names no countable season", () => {
    expect(requestedEpisodeCount(seasons, [9])).toBeNull();
    expect(requestedEpisodeCount([{ seasonNumber: 2, totalEpisodeCount: 0, episodeCount: 0 }], [2])).toBeNull();
    expect(requestedEpisodeCount(null, null)).toBeNull();
    expect(requestedEpisodeCount([], null)).toBeNull();
  });
});