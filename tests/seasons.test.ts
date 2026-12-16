import { describe, expect, it } from "vitest";
import {
  activeSeasons,
  isSeasonActive,
  seasonBySlug,
  seasonOffSeasonNote,
  seasonPreviewLabel,
  seasonRailLabel,
  seasonRailsFor,
  seasonRowId,
  SEASONS,
} from "@/lib/seasons";

/**
 * The seasonal catalogue is reference data and a UTC calendar. These tests pin
 * the window edges (midnight on the start and end days, and the year wrap), the
 * allowlisted slugs, and the row id / label pair the seam and the page share.
 */
describe("the seasonal catalogue", () => {
  it("has unique slugs and positive keyword ids", () => {
    const slugs = SEASONS.map((season) => season.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(SEASONS.every((season) => Number.isInteger(season.keywordId) && season.keywordId > 0)).toBe(true);
    expect(SEASONS.map((season) => season.slug)).toEqual(["christmas", "halloween", "valentines", "summer"]);
  });

  it("returns null for an unknown or absent season", () => {
    expect(seasonBySlug(undefined)).toBeNull();
    expect(seasonBySlug("")).toBeNull();
    expect(seasonBySlug("banana")).toBeNull();
    expect(seasonBySlug("christmas")?.keywordId).toBe(207317);
  });

  it("keeps Christmas active across the new year and closed in July", () => {
    const christmas = seasonBySlug("christmas")!;
    expect(isSeasonActive(christmas, new Date("2026-11-15T00:00:00Z"))).toBe(true);
    expect(isSeasonActive(christmas, new Date("2026-12-25T12:00:00Z"))).toBe(true);
    expect(isSeasonActive(christmas, new Date("2027-01-05T23:59:59Z"))).toBe(true);
    expect(isSeasonActive(christmas, new Date("2026-11-14T23:59:59Z"))).toBe(false);
    expect(isSeasonActive(christmas, new Date("2027-01-06T00:00:00Z"))).toBe(false);
    expect(isSeasonActive(christmas, new Date("2027-07-01T00:00:00Z"))).toBe(false);
  });

  it("gives each season an inclusive UTC window", () => {
    const halloween = seasonBySlug("halloween")!;
    expect(isSeasonActive(halloween, new Date("2026-10-01T00:00:00Z"))).toBe(true);
    expect(isSeasonActive(halloween, new Date("2026-10-31T23:59:59Z"))).toBe(true);
    expect(isSeasonActive(halloween, new Date("2026-09-30T23:59:59Z"))).toBe(false);
    expect(isSeasonActive(halloween, new Date("2026-11-01T00:00:00Z"))).toBe(false);

    const valentines = seasonBySlug("valentines")!;
    expect(isSeasonActive(valentines, new Date("2027-02-01T00:00:00Z"))).toBe(true);
    expect(isSeasonActive(valentines, new Date("2027-02-15T23:59:59Z"))).toBe(true);
    expect(isSeasonActive(valentines, new Date("2027-02-16T00:00:00Z"))).toBe(false);

    const summer = seasonBySlug("summer")!;
    expect(isSeasonActive(summer, new Date("2026-06-01T00:00:00Z"))).toBe(true);
    expect(isSeasonActive(summer, new Date("2026-08-31T23:59:59Z"))).toBe(true);
    expect(isSeasonActive(summer, new Date("2026-09-01T00:00:00Z"))).toBe(false);
  });

  it("lists only the seasons active on a given day, in catalogue order", () => {
    expect(activeSeasons(new Date("2026-12-16T12:00:00Z")).map((season) => season.slug)).toEqual(["christmas"]);
    expect(activeSeasons(new Date("2026-07-04T12:00:00Z")).map((season) => season.slug)).toEqual(["summer"]);
    expect(activeSeasons(new Date("2026-03-20T12:00:00Z"))).toEqual([]);
  });

  it("builds the row id and labels the seam and page share", () => {
    const christmas = seasonBySlug("christmas")!;
    expect(seasonRowId("christmas", "movie", "popular")).toBe("season:christmas:movie:popular");
    expect(seasonRowId("christmas", "tv", "top-rated")).toBe("season:christmas:tv:top-rated");
    expect(seasonRailLabel(christmas, "movie", "popular")).toBe("Popular Christmas films");
    expect(seasonRailLabel(christmas, "tv", "top-rated")).toBe("Top rated Christmas series");
    expect(seasonPreviewLabel(christmas, "all")).toBe("Christmas picks");
    expect(seasonPreviewLabel(christmas, "films")).toBe("Christmas films");
  });

  it("draws popular and top rated rails per kind under the filter", () => {
    expect(seasonRailsFor("all").map((rail) => `${rail.mediaType}:${rail.cut}`)).toEqual([
      "movie:popular",
      "tv:popular",
      "movie:top-rated",
      "tv:top-rated",
    ]);
    expect(seasonRailsFor("films").map((rail) => `${rail.mediaType}:${rail.cut}`)).toEqual([
      "movie:popular",
      "movie:top-rated",
    ]);
    expect(seasonRailsFor("series").map((rail) => `${rail.mediaType}:${rail.cut}`)).toEqual([
      "tv:popular",
      "tv:top-rated",
    ]);
  });

  it("writes the out-of-season note with the return date", () => {
    expect(seasonOffSeasonNote(seasonBySlug("christmas")!)).toBe(
      "Out of season. Christmas returns on 15 November.",
    );
  });
});
