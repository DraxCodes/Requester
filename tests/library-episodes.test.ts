import { describe, expect, it } from "vitest";
import {
  episodeAvailability,
  episodeAvailabilityLabel,
  seasonCardLine,
  seasonSummaryLine,
} from "@/lib/library";
import { parseEpisodePage, parseEpisodeRow } from "@/server/library/plex";

/**
 * The season lane's pure half: what Plex calls an episode, and what the page
 * says about one. Owned always wins over the air date; *Missing* is only said
 * of an episode that has aired; an undated episode is never called missing.
 */

const TODAY = "2026-11-28";

function row(extra: Record<string, unknown> = {}) {
  return {
    ratingKey: "101",
    type: "episode",
    grandparentRatingKey: "10",
    parentIndex: 1,
    index: 1,
    ...extra,
  };
}

describe("parsing a Plex episode", () => {
  const shows = new Map([["10", 1399]]);

  it("resolves the show through grandparentRatingKey and reads both indexes", () => {
    const episodes = parseEpisodePage(
      { MediaContainer: { Metadata: [row(), row({ ratingKey: "102", index: 2 })] } },
      shows,
    );

    expect(episodes).toEqual([
      { showTmdbId: 1399, sourceItemId: "101", seasonNumber: 1, episodeNumber: 1 },
      { showTmdbId: 1399, sourceItemId: "102", seasonNumber: 1, episodeNumber: 2 },
    ]);
  });

  it("accepts numeric ids as Plex sometimes sends them", () => {
    const episodes = parseEpisodePage(
      { MediaContainer: { Metadata: [row({ grandparentRatingKey: 10, ratingKey: 101 })] } },
      shows,
    );
    expect(episodes).toHaveLength(1);
  });

  it("drops an episode whose show has no TMDB identity", () => {
    expect(parseEpisodeRow(row({ grandparentRatingKey: "unknown" }), shows)).toBeNull();
    expect(parseEpisodeRow(row({ grandparentRatingKey: undefined }), shows)).toBeNull();
  });

  it("drops a row that is not a numbered episode", () => {
    expect(parseEpisodeRow(row({ parentIndex: undefined }), shows)).toBeNull();
    expect(parseEpisodeRow(row({ index: undefined }), shows)).toBeNull();
    expect(parseEpisodeRow(row({ index: -1 }), shows)).toBeNull();
    expect(parseEpisodeRow(row({ parentIndex: 1.5 }), shows)).toBeNull();
    expect(parseEpisodeRow(row({ ratingKey: undefined }), shows)).toBeNull();
  });

  it("keeps specials (season 0) as episodes", () => {
    const episode = parseEpisodeRow(row({ parentIndex: 0 }), shows);
    expect(episode).toMatchObject({ seasonNumber: 0 });
  });
});

describe("one episode's status", () => {
  it("calls an owned episode On Plex whatever the date says", () => {
    const owned = new Set([1]);
    expect(episodeAvailability(owned, { number: 1, airDate: "2020-01-01" }, TODAY)).toBe("on-plex");
    expect(episodeAvailability(owned, { number: 1, airDate: "2099-01-01" }, TODAY)).toBe("on-plex");
    expect(episodeAvailability(owned, { number: 1, airDate: null }, TODAY)).toBe("on-plex");
  });

  it("calls an aired, absent episode Missing", () => {
    const owned = new Set<number>();
    expect(episodeAvailability(owned, { number: 2, airDate: "2020-01-01" }, TODAY)).toBe("missing");
  });

  it("treats today as aired", () => {
    expect(episodeAvailability(new Set(), { number: 2, airDate: TODAY }, TODAY)).toBe("missing");
  });

  it("calls a future episode Upcoming", () => {
    expect(episodeAvailability(new Set(), { number: 3, airDate: "2026-12-12" }, TODAY)).toBe(
      "upcoming",
    );
  });

  it("calls an episode with no date Upcoming rather than Missing", () => {
    expect(episodeAvailability(new Set(), { number: 4, airDate: null }, TODAY)).toBe("upcoming");
  });

  it("writes the pill's words", () => {
    expect(episodeAvailabilityLabel("on-plex", "2020-01-01")).toBe("On Plex");
    expect(episodeAvailabilityLabel("missing", "2020-01-01")).toBe("Missing");
    expect(episodeAvailabilityLabel("upcoming", "2026-12-12")).toBe("Upcoming 12 Dec 2026");
    expect(episodeAvailabilityLabel("upcoming", null)).toBe("Upcoming");
  });
});

describe("the season header line", () => {
  it("says All when every listed episode is owned", () => {
    expect(seasonSummaryLine({ owned: 6, missing: 0, upcoming: 0 }, 6)).toBe("All 6 on Plex");
  });

  it("splits a partial season into owned, missing and upcoming", () => {
    expect(seasonSummaryLine({ owned: 3, missing: 2, upcoming: 1 }, 6)).toBe(
      "3 of 6 on Plex · 2 missing · 1 upcoming",
    );
  });

  it("omits a zero segment instead of printing zero", () => {
    expect(seasonSummaryLine({ owned: 3, missing: 3, upcoming: 0 }, 6)).toBe(
      "3 of 6 on Plex · 3 missing",
    );
  });

  it("says None when nothing is owned", () => {
    expect(seasonSummaryLine({ owned: 0, missing: 3, upcoming: 3 }, 6)).toBe(
      "None on Plex · 3 missing · 3 upcoming",
    );
  });

  it("says nothing for a season TMDB lists no episodes for", () => {
    expect(seasonSummaryLine({ owned: 0, missing: 0, upcoming: 0 }, 0)).toBeNull();
  });
});

describe("the season card line", () => {
  it("states owned vs listed, never missing vs upcoming", () => {
    expect(seasonCardLine(6, 6)).toBe("On Plex");
    expect(seasonCardLine(3, 6)).toBe("3 of 6 on Plex");
    expect(seasonCardLine(0, 6)).toBe("None on Plex");
  });

  it("treats more owned rows than TMDB lists as complete", () => {
    expect(seasonCardLine(7, 6)).toBe("On Plex");
  });

  it("says nothing when there is no count to compare", () => {
    expect(seasonCardLine(0, 0)).toBeNull();
  });

  it("supports an explicit server label such as Jellyfin", () => {
    expect(episodeAvailabilityLabel("on-plex", "2020-01-01", "Jellyfin")).toBe("On Jellyfin");
    expect(seasonSummaryLine({ owned: 6, missing: 0, upcoming: 0 }, 6, "Jellyfin")).toBe(
      "All 6 on Jellyfin",
    );
    expect(seasonSummaryLine({ owned: 0, missing: 2, upcoming: 0 }, 2, "Jellyfin")).toBe(
      "None on Jellyfin · 2 missing",
    );
    expect(seasonCardLine(0, 6, "Jellyfin")).toBe("None on Jellyfin");
    expect(seasonCardLine(3, 6, "Jellyfin")).toBe("3 of 6 on Jellyfin");
    expect(seasonCardLine(6, 6, "Jellyfin")).toBe("On Jellyfin");
  });
});