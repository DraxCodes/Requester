import { describe, expect, it } from "vitest";
import { parseTimeleft, progressFromQueue } from "@/server/arr/progress";

describe("parseTimeleft", () => {
  it("reads hours, minutes and seconds", () => {
    expect(parseTimeleft("00:12:34")).toBe(754);
  });

  it("reads a day prefix", () => {
    expect(parseTimeleft("1.02:03:04")).toBe(93_784);
  });

  it("refuses anything it cannot parse", () => {
    expect(parseTimeleft("")).toBeNull();
    expect(parseTimeleft(null)).toBeNull();
    expect(parseTimeleft("12:34")).toBeNull();
    expect(parseTimeleft("a while")).toBeNull();
  });
});

describe("progressFromQueue", () => {
  it("turns byte counts into a percentage and keeps the estimate", () => {
    const body = {
      totalRecords: 1,
      records: [{ movieId: 6, size: 1_000, sizeleft: 420, timeleft: "00:18:00" }],
    };
    expect(progressFromQueue(body, "movieId", 6)).toEqual({ percent: 58, etaSeconds: 1080 });
  });

  it("matches the row for this title, not the first row on the page", () => {
    const body = {
      records: [
        { movieId: 2, size: 1_000, sizeleft: 0, timeleft: "00:00:00" },
        { movieId: 6, size: 1_000, sizeleft: 750, timeleft: "00:05:00" },
      ],
    };
    expect(progressFromQueue(body, "movieId", 6)?.percent).toBe(25);
  });

  it("reads a series queue row by its own id field", () => {
    const body = { records: [{ seriesId: 42, size: 2_000, sizeleft: 500, timeleft: "00:01:00" }] };
    expect(progressFromQueue(body, "seriesId", 42)?.percent).toBe(75);
  });

  it("has no percentage when arr knows no bytes", () => {
    // A queue row in the middle of searching has no `size` yet. Zero would be a
    // wrong answer where "unknown" is the true one.
    expect(progressFromQueue({ records: [{ movieId: 6, status: "queued" }] }, "movieId", 6)).toBeNull();
    expect(progressFromQueue({ records: [{ movieId: 6, size: 0, sizeleft: 0 }] }, "movieId", 6)).toBeNull();
  });

  it("has no percentage when the title is not on the page", () => {
    expect(progressFromQueue({ records: [{ movieId: 9, size: 10, sizeleft: 1 }] }, "movieId", 6)).toBeNull();
    expect(progressFromQueue({ totalRecords: 0 }, "movieId", 6)).toBeNull();
    expect(progressFromQueue(null, "movieId", 6)).toBeNull();
  });

  it("clamps a queue row that reports more left than it has", () => {
    expect(progressFromQueue({ records: [{ movieId: 6, size: 100, sizeleft: 400 }] }, "movieId", 6)?.percent).toBe(0);
  });
});