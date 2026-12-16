import { describe, expect, it } from "vitest";
import {
  cardGenreLabel,
  FEATURED_GENRES,
  GENRES,
  genreBySlug,
  genreForTitle,
  genreKindForTitle,
  genreKindsFor,
  genreMissingKindCopy,
  genreRailLabel,
  genreRailSpecs,
  genreRowId,
  genreSubtitle,
  titleGenres,
} from "@/lib/genres";

/**
 * The catalogue is reference data with three jobs: name a title's genre, build
 * a stable URL, and pair TMDB's two vocabularies without lying. These tests pin
 * the pairings that would otherwise be silently wrong (878 vs 10765) and the
 * one-kind genres that must not grow an empty rail.
 */
describe("the genre catalogue", () => {
  it("has one slug per genre and no duplicate id within a kind", () => {
    const slugs = GENRES.map((genre) => genre.slug);
    expect(new Set(slugs).size).toBe(slugs.length);

    for (const mediaType of ["movie", "tv"] as const) {
      const ids = GENRES.flatMap((genre) => {
        const kind = mediaType === "movie" ? genre.movie : genre.tv;
        return kind ? [kind.id] : [];
      });
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it("features only slugs that exist", () => {
    expect(FEATURED_GENRES.every((slug) => genreBySlug(slug) !== null)).toBe(true);
    expect(FEATURED_GENRES).toContain("sci-fi");
  });

  it("pairs Science Fiction and Sci-Fi & Fantasy under one Sci-Fi page", () => {
    expect(genreForTitle("movie", 878)?.slug).toBe("sci-fi");
    expect(genreForTitle("tv", 10765)?.slug).toBe("sci-fi");
    expect(genreForTitle("tv", null, "SCI-FI & FANTASY")?.slug).toBe("sci-fi");
    // Film Fantasy is its own page, not the TV Sci-Fi & Fantasy genre.
    expect(genreForTitle("movie", 14)?.slug).toBe("fantasy");
  });

  it("knows which genres have only one kind", () => {
    const horror = genreBySlug("horror")!;
    expect(horror.movie?.id).toBe(27);
    expect(horror.tv).toBeUndefined();

    const kids = genreBySlug("kids")!;
    expect(kids.movie).toBeUndefined();
    expect(kids.tv?.id).toBe(10762);
  });

  it("names the rails a kind filter will draw, once for page and seam", () => {
    const horror = genreBySlug("horror")!;
    expect(genreKindsFor(horror, "all")).toEqual(["movie"]);
    expect(genreKindsFor(horror, "series")).toEqual([]);
    expect(genreKindsFor(genreBySlug("kids")!, "all")).toEqual(["tv"]);
    expect(genreKindsFor(genreBySlug("sci-fi")!, "all")).toEqual(["movie", "tv"]);
    expect(genreKindsFor(genreBySlug("sci-fi")!, "films")).toEqual(["movie"]);
    expect(genreKindsFor(genreBySlug("sci-fi")!, "series")).toEqual(["tv"]);
  });

  it("round-trips every catalogue id and name to its slug", () => {
    // The seed's fixtures draw from these ids; an id or label that resolved to
    // the wrong slug would put the wrong destination on a chip and the wrong
    // rail under a heading, and nothing else in the app would notice.
    for (const genre of GENRES) {
      for (const mediaType of ["movie", "tv"] as const) {
        const kind = mediaType === "movie" ? genre.movie : genre.tv;
        if (!kind) continue;
        expect(genreForTitle(mediaType, kind.id)?.slug).toBe(genre.slug);
        expect(genreForTitle(mediaType, null, kind.label)?.slug).toBe(genre.slug);
      }
    }
  });

  it("returns null rather than guessing an unknown genre", () => {
    expect(genreBySlug("banana")).toBeNull();
    expect(genreForTitle("movie", 999999)).toBeNull();
    expect(genreForTitle("movie", null, "Not A Genre")).toBeNull();
  });

  it("short-labels a card from ids or from a cached name", () => {
    expect(cardGenreLabel({ mediaType: "movie", genreIds: [878, 12] })).toBe("Sci-Fi");
    expect(cardGenreLabel({ mediaType: "tv", genres: ["Sci-Fi & Fantasy"] })).toBe("Sci-Fi");
    // An unknown name still shows: the card knows something even when the
    // catalogue cannot link it.
    expect(cardGenreLabel({ mediaType: "movie", genres: ["New Genre"] })).toBe("New Genre");
    expect(cardGenreLabel({ mediaType: "movie" })).toBeNull();
  });

  it("builds title chips from names and falls back to ids", () => {
    const fromDetail = titleGenres("movie", ["Science Fiction", "Adventure"], [878, 12]);
    expect(fromDetail.map((entry) => [entry.name, entry.genre?.slug])).toEqual([
      ["Science Fiction", "sci-fi"],
      ["Adventure", "adventure"],
    ]);

    const fromList = titleGenres("tv", undefined, [10765]);
    expect(fromList).toEqual([{ name: "Sci-Fi & Fantasy", genre: genreBySlug("sci-fi") }]);

    // A name with no catalogue match still renders, without a destination.
    expect(titleGenres("movie", ["New Genre"])).toEqual([{ name: "New Genre", genre: null }]);
  });

  it("names a rail by the kind's own label", () => {
    const sciFi = genreBySlug("sci-fi")!;
    expect(genreRailLabel(sciFi, "movie", "popular")).toBe("Popular sci-fi films");
    expect(genreRailLabel(sciFi, "tv", "popular")).toBe("Popular sci-fi & fantasy series");
    expect(genreRailLabel(sciFi, "movie", "top-rated")).toBe("Top rated sci-fi films");
    expect(genreRailLabel(sciFi, "tv", "hidden-gems")).toBe("Hidden gem sci-fi & fantasy series");
    expect(genreRailLabel(sciFi, "tv", "upcoming")).toBe("Sci-fi & fantasy series coming soon");
  });

  it("describes only the rails the filter will draw", () => {
    const sciFi = genreBySlug("sci-fi")!;
    expect(genreSubtitle(sciFi, "all", "popular")).toBe(
      "Popular, top rated and hidden gems in sci-fi films and sci-fi & fantasy series.",
    );
    expect(genreSubtitle(sciFi, "films", "popular")).toBe(
      "Popular, top rated, coming soon and hidden gems in sci-fi films.",
    );
    expect(genreSubtitle(sciFi, "series", "upcoming")).toBe("Sci-fi & fantasy series coming soon.");

    // A one-kind genre names only the rail it has, and says nothing at all when
    // the chosen kind has none.
    expect(genreSubtitle(genreBySlug("horror")!, "all", "popular")).toBe(
      "Popular, top rated, coming soon and hidden gems in horror films.",
    );
    expect(genreSubtitle(genreBySlug("horror")!, "series", "popular")).toBe("");
  });

  it("draws the sibling cuts under the cold-render cap", () => {
    const sciFi = genreBySlug("sci-fi")!;
    // Both kinds, default view: six rails — three cuts x two kinds.
    expect(genreRailSpecs(sciFi, "all", "popular").map((rail) => `${rail.mediaType}:${rail.cut}`)).toEqual([
      "movie:popular",
      "tv:popular",
      "movie:top-rated",
      "tv:top-rated",
      "movie:hidden-gems",
      "tv:hidden-gems",
    ]);
    // One kind gets all four cuts.
    expect(genreRailSpecs(sciFi, "films", "popular").map((rail) => rail.cut)).toEqual([
      "popular",
      "top-rated",
      "hidden-gems",
      "upcoming",
    ]);
    // The old ?sort=upcoming deep link stays narrow: one rail per kind.
    expect(genreRailSpecs(sciFi, "all", "upcoming").map((rail) => `${rail.mediaType}:${rail.cut}`)).toEqual([
      "movie:upcoming",
      "tv:upcoming",
    ]);
    expect(genreRailSpecs(genreBySlug("horror")!, "series", "popular")).toEqual([]);
  });

  it("says a genre is one kind rather than drawing an empty rail", () => {
    expect(genreMissingKindCopy(genreBySlug("horror")!, "series")?.title).toBe(
      "This genre is films only.",
    );
    expect(genreMissingKindCopy(genreBySlug("kids")!, "films")?.title).toBe(
      "This genre is series only.",
    );
    expect(genreMissingKindCopy(genreBySlug("horror")!, "all")).toBeNull();
  });

  it("builds the row id the cache and the spec share", () => {
    expect(genreRowId("movie", 878, "popular")).toBe("genre:movie:878:popular");
    expect(genreRowId("tv", 10765, "upcoming")).toBe("genre:tv:10765:upcoming");
    expect(genreRowId("movie", 878, "top-rated")).toBe("genre:movie:878:top-rated");
    expect(genreRowId("movie", 878, "hidden-gems")).toBe("genre:movie:878:hidden-gems");
    expect(genreKindForTitle("tv", 10765)?.label).toBe("Sci-Fi & Fantasy");
  });
});