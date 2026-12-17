import { describe, expect, it } from "vitest";
import { seasonNoticeLine } from "@/lib/request-copy";

/**
 * The line a season page shows instead of an Ask button when the series already
 * has a request. It has to be true for three shapes: whole series, this season,
 * and a scope that does not include this season.
 */
describe("seasonNoticeLine", () => {
  it("says every season is covered when the whole series was asked for", () => {
    expect(seasonNoticeLine(null, 3, "Andor")).toBe(
      "Andor was asked for as a whole series, so every season is already on its way.",
    );
  });

  it("says this season is on its way when the scope includes it", () => {
    expect(seasonNoticeLine([2, 3], 3, "Andor")).toBe("Season 3 is already on its way.");
  });

  it("names the scope when this season is not part of it", () => {
    const line = seasonNoticeLine([1, 2], 4, "Andor");
    expect(line).toContain("Andor was asked for as seasons 1 and 2.");
    expect(line).toContain("Season 4 is not part of that request");
    // The next step has to be named, because the button cannot be the next step.
    expect(line).toContain("Sonarr");
  });

  it("collapses a run to a range in the same words the chip uses", () => {
    expect(seasonNoticeLine([1, 2, 3], 5, "Andor")).toContain("seasons 1–3");
  });

  it("does not need a title to make sense", () => {
    expect(seasonNoticeLine([2], 3, null)).toContain("This series was asked for as season 2.");
  });

  it("calls season 0 Specials and adjusts copy for inArr status", () => {
    expect(seasonNoticeLine([0], 0, "Andor")).toBe("Specials is already on its way.");
    expect(seasonNoticeLine([1], 0, "Andor")).toContain("Specials is not part of that request");
    expect(seasonNoticeLine(null, 2, "Andor", "inArr")).toContain("already in Sonarr");
    expect(seasonNoticeLine([2], 2, "Andor", "inArr")).toBe("Season 2 is already tracked in Sonarr.");
  });
});