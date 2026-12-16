import { describe, expect, it } from "vitest";
import {
  BROWSE_FILTERS,
  FILTER_LABEL,
  filterHref,
  genreHref,
  parseBrowseFilter,
  parseBrowseGenre,
  parseBrowseSeason,
  parseGenreSort,
  seasonHref,
  subtitleFor,
  withRefresh,
} from "@/lib/browse-filter";

/**
 * The filter is URL state, and the URL is the only state (lane 1, D1-A). These
 * are the three things a page can get wrong without noticing: what an edited
 * `?type=` means, whether a link keeps the search, and whether the sentence at
 * the top agrees with the rails under it.
 */
describe("the browse filter", () => {
  it("treats an absent or unknown value as All", () => {
    expect(parseBrowseFilter(undefined)).toBe("all");
    expect(parseBrowseFilter("")).toBe("all");
    expect(parseBrowseFilter("all")).toBe("all");
    // Not a 404 and not a guess: a hand-edited URL renders the default page.
    expect(parseBrowseFilter("banana")).toBe("all");
    expect(parseBrowseFilter("movie")).toBe("all");
    expect(parseBrowseFilter("Films")).toBe("all");
  });

  it("reads the two cuts the chips offer", () => {
    expect(parseBrowseFilter("films")).toBe("films");
    expect(parseBrowseFilter("series")).toBe("series");
  });

  it("drops the parameter for All, so the default page has one URL", () => {
    expect(filterHref({ path: "/browse", filter: "all" })).toBe("/browse");
    expect(filterHref({ path: "/", filter: "all" })).toBe("/");
    expect(filterHref({ path: "/browse", filter: "films" })).toBe("/browse?type=films");
    expect(filterHref({ path: "/", filter: "series" })).toBe("/?type=series");
  });

  it("keeps the search when the filter changes, and the filter when the search clears", () => {
    expect(filterHref({ path: "/", filter: "films", q: "dune" })).toBe("/?type=films&q=dune");
    expect(filterHref({ path: "/", filter: "all", q: "dune" })).toBe("/?q=dune");
    // Whitespace is not a search.
    expect(filterHref({ path: "/", filter: "films", q: "  " })).toBe("/?type=films");
  });

  it("puts the retry flag on a filtered link without losing the filter", () => {
    expect(withRefresh("/browse")).toBe("/browse?refresh=1");
    expect(withRefresh("/browse?type=films")).toBe("/browse?type=films&refresh=1");
  });

  it("labels the chips in the words the cards use", () => {
    expect(BROWSE_FILTERS.map((filter) => FILTER_LABEL[filter])).toEqual(["All", "Films", "Series"]);
  });

  it("describes the rails it actually shows", () => {
    // The sentence is the page's promise about its own contents: All has three
    // rails, Films and Series have two, and each names only what is there.
    expect(subtitleFor("all")).toContain("cinemas soon");
    expect(subtitleFor("all")).toContain("still airing");
    expect(subtitleFor("films")).toContain("Popular films");
    expect(subtitleFor("films")).not.toContain("airing");
    expect(subtitleFor("series")).toContain("Popular series");
    expect(subtitleFor("series")).not.toContain("cinemas");
  });
});

describe("the genre filter", () => {
  it("treats an unknown or absent genre as no genre", () => {
    expect(parseBrowseGenre(undefined)).toBeNull();
    expect(parseBrowseGenre("")).toBeNull();
    expect(parseBrowseGenre("banana")).toBeNull();
    expect(parseBrowseGenre("sci-fi")).toBe("sci-fi");
    expect(parseBrowseGenre("  sci-fi  ")).toBe("sci-fi");
  });

  it("defaults the order to popular and accepts only upcoming", () => {
    expect(parseGenreSort(undefined)).toBe("popular");
    expect(parseGenreSort("upcoming")).toBe("upcoming");
    expect(parseGenreSort("popular")).toBe("popular");
    expect(parseGenreSort("newest")).toBe("popular");
  });

  it("writes the genre and only a non-default order", () => {
    expect(filterHref({ path: "/browse", filter: "all", genre: "sci-fi" })).toBe(
      "/browse?genre=sci-fi",
    );
    expect(filterHref({ path: "/browse", filter: "all", genre: "sci-fi", sort: "popular" })).toBe(
      "/browse?genre=sci-fi",
    );
    expect(filterHref({ path: "/browse", filter: "all", genre: "sci-fi", sort: "upcoming" })).toBe(
      "/browse?genre=sci-fi&sort=upcoming",
    );
  });

  it("keeps the genre when the type changes and the type when the order changes", () => {
    expect(
      filterHref({ path: "/browse", filter: "films", genre: "sci-fi", sort: "upcoming" }),
    ).toBe("/browse?type=films&genre=sci-fi&sort=upcoming");
    expect(filterHref({ path: "/browse", filter: "series", genre: "sci-fi" })).toBe(
      "/browse?type=series&genre=sci-fi",
    );
  });

  it("drops the genre when All genres is chosen", () => {
    expect(filterHref({ path: "/browse", filter: "films", genre: null, sort: "upcoming" })).toBe(
      "/browse?type=films",
    );
  });

  it("sends a title chip to the canonical genre page", () => {
    expect(genreHref("sci-fi")).toBe("/browse?genre=sci-fi");
    expect(genreHref("horror")).toBe("/browse?genre=horror");
  });

  it("keeps genre and order on a retry", () => {
    expect(withRefresh(filterHref({ path: "/browse", filter: "all", genre: "sci-fi" }))).toBe(
      "/browse?genre=sci-fi&refresh=1",
    );
  });
});

describe("the season filter", () => {
  it("treats an unknown or absent season as none", () => {
    expect(parseBrowseSeason(undefined)).toBeNull();
    expect(parseBrowseSeason("")).toBeNull();
    expect(parseBrowseSeason("banana")).toBeNull();
    expect(parseBrowseSeason("christmas")).toBe("christmas");
    expect(parseBrowseSeason("  summer  ")).toBe("summer");
  });

  it("writes a season parameter and drops genre/sort while it is set", () => {
    expect(seasonHref("christmas")).toBe("/browse?season=christmas");
    expect(filterHref({ path: "/browse", filter: "films", season: "halloween" })).toBe(
      "/browse?type=films&season=halloween",
    );
    expect(
      filterHref({ path: "/browse", filter: "all", genre: "sci-fi", sort: "upcoming", season: "summer" }),
    ).toBe("/browse?season=summer");
    // Leaving the seasonal page goes back to the genre or the default shelf.
    expect(filterHref({ path: "/browse", filter: "all", genre: "sci-fi", season: null })).toBe(
      "/browse?genre=sci-fi",
    );
  });
});