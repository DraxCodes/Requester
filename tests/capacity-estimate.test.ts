import { describe, expect, it } from "vitest";
import {
  approximate,
  estimateEpisodesBytes,
  estimateMovieBytes,
  howManyFit,
  medianBytesPerMinute,
  upperMegabytesPerMinute,
} from "@/server/capacity/estimate";

const GB = 1024 * 1024 * 1024;
const MB = 1024 * 1024;

describe("upperMegabytesPerMinute", () => {
  it("takes the largest allowed quality, because that is what may be grabbed", () => {
    expect(upperMegabytesPerMinute([{ megabytesPerMinute: 40 }, { megabytesPerMinute: 120 }])).toBe(120);
  });

  it("ignores nonsense bands", () => {
    expect(upperMegabytesPerMinute([{ megabytesPerMinute: 0 }, { megabytesPerMinute: -5 }])).toBeNull();
    expect(upperMegabytesPerMinute([])).toBeNull();
  });
});

describe("estimateMovieBytes", () => {
  it("multiplies runtime by the profile's per-minute ceiling", () => {
    // 90 minutes at 120 MB/min is 10.5 GB.
    expect(estimateMovieBytes({ runtimeMinutes: 90, megabytesPerMinute: 120 })).toBe(Math.round(90 * 120 * MB));
  });

  it("prefers an explicit cap over the multiplication", () => {
    expect(estimateMovieBytes({ runtimeMinutes: 180, megabytesPerMinute: 120, capBytes: 10 * GB })).toBe(10 * GB);
  });

  it("says nothing when it knows nothing", () => {
    expect(estimateMovieBytes({ runtimeMinutes: null, megabytesPerMinute: 120 })).toBeNull();
    expect(estimateMovieBytes({ runtimeMinutes: 90, megabytesPerMinute: null })).toBeNull();
    expect(estimateMovieBytes({ runtimeMinutes: 0, megabytesPerMinute: 120 })).toBeNull();
  });
});

describe("medianBytesPerMinute", () => {
  it("takes the middle rate, not the average", () => {
    // Rates: 50, 100, 1000 — a mean would be dragged by the outlier.
    const rate = medianBytesPerMinute([
      { sizeBytes: 50 * MB * 60, runtimeMinutes: 60 },
      { sizeBytes: 100 * MB * 60, runtimeMinutes: 60 },
      { sizeBytes: 1000 * MB * 60, runtimeMinutes: 60 },
    ]);
    expect(rate).toBe(100 * MB);
  });

  it("averages the two middles for an even count", () => {
    const rate = medianBytesPerMinute([
      { sizeBytes: 100 * MB * 60, runtimeMinutes: 60 },
      { sizeBytes: 200 * MB * 60, runtimeMinutes: 60 },
    ]);
    expect(rate).toBe(150 * MB);
  });

  it("drops samples with no runtime", () => {
    expect(medianBytesPerMinute([{ sizeBytes: 100 * MB, runtimeMinutes: 0 }])).toBeNull();
    expect(medianBytesPerMinute([])).toBeNull();
  });
});

describe("estimateEpisodesBytes", () => {
  it("scales the household's own rate over the episodes asked for", () => {
    expect(estimateEpisodesBytes({ episodes: 8, runtimeMinutes: 50, bytesPerMinute: 100 * MB })).toBe(
      Math.round(8 * 50 * 100 * MB),
    );
  });

  it("has no estimate without a rate", () => {
    expect(estimateEpisodesBytes({ episodes: 8, bytesPerMinute: null })).toBeNull();
    expect(estimateEpisodesBytes({ episodes: 0, bytesPerMinute: 100 })).toBeNull();
  });
});

describe("approximate", () => {
  it("never claims precision it does not have", () => {
    expect(approximate(9 * GB)).toBe("≈ 9 GB");
    expect(approximate(1.5 * GB)).toBe("≈ 1.5 GB");
    expect(approximate(500 * MB)).toBe("≈ 500 MB");
  });

  it("says unknown rather than zero", () => {
    expect(approximate(null)).toBe("unknown size");
    expect(approximate(0)).toBe("unknown size");
  });
});

describe("howManyFit", () => {
  it("floors, because half a film is not a film", () => {
    expect(howManyFit(47 * GB, 9 * GB)).toBe(5);
  });

  it("has no answer without both numbers", () => {
    expect(howManyFit(null, 9 * GB)).toBeNull();
    expect(howManyFit(47 * GB, 0)).toBeNull();
  });
});