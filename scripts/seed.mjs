import { mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { pathToFileURL } from "node:url";
import { DB_PATH } from "./verify-config.mjs";

/**
 * Puts the verify database into the state a brand-new install is in: the schema,
 * and nothing else.
 *
 * It deliberately does not write a setup-token row. The server rotates that token
 * on every boot (`ensureBootstrapToken`), so a seeded hash would be overwritten
 * before anything could use it. `capture.mjs` reads the token the server prints,
 * which is what an operator does with `docker compose logs` — so the run proves
 * the real banner rather than a fixture.
 */
export function seed({ dbPath = DB_PATH, migrationsFolder = join(process.cwd(), "drizzle") } = {}) {
  mkdirSync(dirname(dbPath), { recursive: true });

  for (const suffix of ["", "-wal", "-shm"]) {
    rmSync(`${dbPath}${suffix}`, { force: true });
  }

  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite), { migrationsFolder });

  const users = sqlite.prepare("select count(*) c from user").get();
  const tables = sqlite
    .prepare("select count(*) c from sqlite_master where type = 'table'")
    .get();

  sqlite.close();

  return { dbPath, users: users.c, tables: tables.c };
}

/**
 * A fixed poster wall for the verify database.
 *
 * The capture run must not depend on a real TMDB key or on what is trending on
 * the day it runs, so the wall's order and text come from here. The poster
 * paths are real TMDB files, fetched through the app's own proxy at capture
 * time, so the image latency and the 2:3 boxes are still real.
 *
 * This is verify-only: `seed()` above stays a brand-new install, and the
 * capture calls this after it has photographed the empty state.
 */

/**
 * TMDB genre ids for the fixture titles that have known genres.
 *
 * The seed writes cached payloads, so nothing here is parsed: these are the
 * ids a list response would have carried. `genre_ids` is what the card's genre
 * line reads; the detail names stay in `genres`.
 */
const SHELF_GENRE_IDS = {
  634649: [28, 12, 878],
  568124: [16, 10751],
  438631: [878, 12],
  527774: [16, 12],
  791373: [28, 14],
  624860: [878],
  475557: [80, 53, 18],
  259909: [18, 80],
  85077: [18, 10751],
  37854: [16, 10759],
  2190: [16, 35],
};

export const SHELF_FIXTURES = [
  {
    tmdbId: 634649,
    mediaType: "movie",
    title: "Spider-Man: No Way Home",
    year: 2021,
    posterPath: "/1g0dhYtq4irTY1GPXvft6k4YLjm.jpg",
    // The one title the detail evidence opens, so it carries a detail payload:
    // the capture then exercises the detail page's own layout without needing a
    // TMDB key or an upstream call. A real detail visit writes the same fields.
    tagline: "The multiverse unleashed.",
    runtimeMinutes: 148,
    status: "Released",
    genres: ["Action", "Adventure", "Science Fiction"],
    director: { id: 1168051, name: "Jon Watts" },
    // The lead carries a TMDB id so the title page's "More with …" rail has a
    // person to follow; the roster below is otherwise display data.
    cast: [
      { id: 1136406, name: "Tom Holland", character: "Peter Parker", profilePath: "/xKBAaPIa1c7tzZD3Y0MhBLv4hPE.jpg" },
      { id: 505710, name: "Zendaya", character: "MJ", profilePath: "/1qup8tSt95HLbcy2c2xrx4iJNxv.jpg" },
      {
        name: "Benedict Cumberbatch",
        character: "Doctor Strange",
        profilePath: "/wz3MRiMmoz6b5X3oSzMRC9nLxY1.jpg",
      },
      { name: "Jacob Batalon", character: "Ned Leeds", profilePath: "/53YhaL4xw4Sb1ssoHkeSSBaO29c.jpg" },
      { name: "Jon Favreau", character: "Happy Hogan", profilePath: "/8MtRRnEHaBSw8Ztdl8saXiw1egP.jpg" },
      // No photo on purpose: the sixth card is the initials fallback, and the
      // capture asserts both states in one rail.
      { name: "Marisa Tomei", character: "Aunt May" },
    ],
    // Three real, embeddable videos in TMDB's type vocabulary, so the evidence
    // photographs the multi-video shape and opens a player that actually plays.
    trailers: [
      { key: "JfVOs4VSpmA", name: "Official Trailer", type: "Trailer" },
      { key: "rt-2cxAiPJk", name: "Official Teaser Trailer", type: "Teaser" },
      { key: "ww_Vz7-buOk", name: "First 10 Minutes", type: "Clip" },
    ],
    overview:
      "Peter Parker's identity is revealed, and the fallout sends him to Doctor Strange for help — which tears the multiverse open.",
  },
  {
    tmdbId: 568124,
    mediaType: "movie",
    title: "Encanto",
    year: 2021,
    posterPath: "/4j0PNHkMr5ax3IA8tjtxcmPU3QT.jpg",
    // A detail payload, so the title page renders from cache and the chip is the
    // only thing the capture is looking at (lane 2's states reuse these titles).
    runtimeMinutes: 102,
    genres: ["Animation", "Family"],
    // One playable video: the single-control shape, asserted separately from the
    // three-disclosure one.
    trailers: [{ key: "CaimKeDcudo", name: "Official Trailer", type: "Trailer" }],
  },
  {
    tmdbId: 438631,
    mediaType: "movie",
    title: "Dune",
    year: 2021,
    posterPath: "/d5NXSklXo0qyIYkgV94XAgMIckC.jpg",
    runtimeMinutes: 155,
    genres: ["Science Fiction", "Adventure"],
  },
  {
    tmdbId: 527774,
    mediaType: "movie",
    title: "Raya and the Last Dragon",
    year: 2021,
    posterPath: "/lPsD10PP4rgUGiGR4CCXA6iY0QQ.jpg",
    runtimeMinutes: 107,
    genres: ["Animation", "Adventure"],
  },
  {
    tmdbId: 791373,
    mediaType: "movie",
    title: "Zack Snyder's Justice League",
    year: 2021,
    posterPath: "/tnAuB8q5vv7Ax9UAEje5Xi4BXik.jpg",
    runtimeMinutes: 242,
    genres: ["Action", "Fantasy"],
  },
  { tmdbId: 587807, mediaType: "movie", title: "Tom & Jerry", year: 2021, posterPath: "/6KErczPBROQty7QoIsaa6wJYXZi.jpg" },
  { tmdbId: 458576, mediaType: "movie", title: "Monster Hunter", year: 2020, posterPath: "/1UCOF11QCw8kcqvce8LKOO6pimh.jpg" },
  { tmdbId: 464052, mediaType: "movie", title: "Wonder Woman 1984", year: 2020, posterPath: "/8UlWHLMpgZm9bx6QYh0NFoq67TZ.jpg" },
  { tmdbId: 284053, mediaType: "movie", title: "Thor: Ragnarok", year: 2017, posterPath: "/oSLd5GYGsiGgzDPKTwQh7wamO8t.jpg" },
  { tmdbId: 580489, mediaType: "movie", title: "Venom: Let There Be Carnage", year: 2021, posterPath: "/rjkmN1dniUHVYAtwuV3Tji7FsDO.jpg" },
  { tmdbId: 624860, mediaType: "movie", title: "The Matrix Resurrections", year: 2021, posterPath: "/8c4a8kE7PizaGQQnditMmI1xbRp.jpg", runtimeMinutes: 148, genres: ["Science Fiction"] },
  { tmdbId: 566525, mediaType: "movie", title: "Shang-Chi and the Legend of the Ten Rings", year: 2021, posterPath: "/1BIoJGKbXjdFDAqUEiA2VHqkK1Z.jpg" },
  { tmdbId: 550988, mediaType: "movie", title: "Free Guy", year: 2021, posterPath: "/xmbU4JTUm8rsdtn7Y3Fcm30GpeT.jpg" },
  { tmdbId: 512195, mediaType: "movie", title: "Red Notice", year: 2021, posterPath: "/zHxB7uqSrDwynNzj0LPJW1cHoCU.jpg" },
  // The film Plex owns in the capture, so its title page is the availability
  // evidence: a full cached payload, not a card-only row with a stale warning
  // under the pill.
  {
    tmdbId: 475557,
    mediaType: "movie",
    title: "Joker",
    year: 2019,
    posterPath: "/udDclJoHjfjb8Ekgsd4FDteOkCU.jpg",
    overview:
      "A party clown in a failing city keeps getting knocked down, and the man who gets back up is not the one who went down.",
    runtimeMinutes: 122,
    genres: ["Crime", "Thriller", "Drama"],
    cast: [
      { name: "Joaquin Phoenix", character: "Arthur Fleck" },
      { name: "Robert De Niro", character: "Murray Franklin" },
    ],
  },
  // Four series, so the mixed `/trending/all/week` row is really mixed: the All
  // view's popular rail has to lose them when the filter switches to Films, and
  // an all-film fixture set would photograph as the same rail twice.
  { tmdbId: 2190, mediaType: "tv", title: "South Park", year: 1997, posterPath: "/k7n2EVge7G77eMr3brztRGG1fFU.jpg" },
  {
    tmdbId: 259909,
    mediaType: "tv",
    title: "Dexter: Resurrection",
    year: 2025,
    posterPath: "/o2Oyi3boT100bY5kCP4MBiTeetO.jpg",
    // The single-season shape: one row, labelled "Episodes", no heading.
    seasonCount: 1,
    episodeCount: 10,
    genres: ["Drama", "Crime"],
    seasons: [{ number: 1, name: "Season 1", episodeCount: 10, airYear: 2025, posterPath: "/hRD9kvYLbySRvtt9Nh7QK6XECZX.jpg" }],
  },
  {
    tmdbId: 85077,
    mediaType: "tv",
    title: "The Chosen",
    year: 2019,
    posterPath: "/nr0r7YTn1l84KLG1iCSO5ofHTvO.jpg",
    backdropPath: "/2YQFwn9aF7huTFHxn9lFTAn14F.jpg",
    // The season evidence opens this page. The list is written in display
    // order — specials last — because a cached payload bypasses the parser:
    // TMDB's own order is fixed at parse time, and the seed is the payload.
    //
    // The cast carries no profile paths on purpose: the verify database never
    // fetched these people, so the initials fallback is the honest state and it
    // still proves the cast rail sits above the seasons block.
    seasonCount: 5,
    episodeCount: 40,
    genres: ["Drama", "Family"],
    // A series follows its creator for the third rail: episode directors vary,
    // the creator credit is stable. The lead's id is what the actor rail needs.
    creators: [{ id: 1573671, name: "Dallas Jenkins" }],
    cast: [
      { id: 1573670, name: "Jonathan Roumie", character: "Jesus" },
      { name: "Elizabeth Tabish", character: "Mary Magdalene" },
      { name: "Shahar Isaac", character: "Simon Peter" },
    ],
    seasons: [
      { number: 1, name: "Season 1", episodeCount: 8, airYear: 2019, posterPath: "/z5aVnxOQzrLhP2QXd605vVMDWlD.jpg" },
      { number: 2, name: "Season 2", episodeCount: 8, airYear: 2021, posterPath: "/h1gDWOLatQBeqYnDLPUXtgFjWXL.jpg" },
      { number: 3, name: "Season 3", episodeCount: 8, airYear: 2022, posterPath: "/mJHLuZoL58QXljFiFlbacFSAsPc.jpg" },
      { number: 4, name: "Season 4", episodeCount: 8, airYear: 2024, posterPath: "/qR6MlNq5UDEENEjq5YqTjgw8Kol.jpg" },
      { number: 5, name: "Season 5", episodeCount: 8, airYear: 2025, posterPath: "/AobxCDBPhzV5rgNapLTVGb6Crir.jpg" },
      // Season 0 is reference, not season one, so it sorts last. No poster on
      // purpose: the grid and the season header must show the typographic
      // fallback, and Specials is the honest place for that state.
      { number: 0, name: "Specials", episodeCount: 0, airYear: 2017, posterPath: null },
    ],
    // One playable video, so the trailer section exists: "seasons come before
    // the trailer" is a claim about DOM order and needs a page that has both.
    trailers: [{ key: "JfVOs4VSpmA", name: "Official Trailer", type: "Trailer" }],
  },
  {
    tmdbId: 37854,
    mediaType: "tv",
    title: "One Piece",
    year: 1999,
    posterPath: "/dB4EDhre2dsC2kxYDavyKWqLQwi.jpg",
    // The partially owned series the episode evidence opens. Plex has three of
    // these six episodes; the season page and card are what turn that into a
    // photograph of all three statuses. No season poster on purpose: the
    // typographic fallback is a state the season grid must survive anyway.
    overview: "A rubber man and his crew go looking for the world's greatest treasure.",
    genres: ["Animation", "Action", "Adventure"],
    seasonCount: 1,
    episodeCount: 6,
    seasons: [{ number: 1, name: "Season 1", episodeCount: 6, airYear: 1999 }],
  },
].map((title) => ({
  overview: "",
  backdropPath: null,
  voteAverage: null,
  ...title,
  ...(SHELF_GENRE_IDS[title.tmdbId] ? { genreIds: SHELF_GENRE_IDS[title.tmdbId] } : {}),
}));

/**
 * The shelf's movie-only edition, behind the "Films" filter.
 *
 * The app fetches `/trending/movie/week` for this rail; the fixture set is the
 * movie half of `SHELF_FIXTURES`, so the All and Films views differ by exactly
 * the four series above — which is the claim the filter makes.
 */
export const TRENDING_MOVIE_FIXTURES = SHELF_FIXTURES.filter((title) => title.mediaType === "movie");

/**
 * "Popular series this week", behind the "Series" filter.
 *
 * Chosen once from a live `/trending/tv/week`, and deliberately disjoint from
 * `SERIES_ON_AIR_FIXTURES`: those two rails are on screen together in the Series
 * view, and a shared fixture set would photograph as one list twice.
 */
export const TRENDING_TV_FIXTURES = [
  { tmdbId: 85077, title: "The Chosen", year: 2019, posterPath: "/nr0r7YTn1l84KLG1iCSO5ofHTvO.jpg" },
  { tmdbId: 259909, title: "Dexter: Resurrection", year: 2025, posterPath: "/o2Oyi3boT100bY5kCP4MBiTeetO.jpg" },
  { tmdbId: 37854, title: "One Piece", year: 1999, posterPath: "/dB4EDhre2dsC2kxYDavyKWqLQwi.jpg" },
  { tmdbId: 2190, title: "South Park", year: 1997, posterPath: "/k7n2EVge7G77eMr3brztRGG1fFU.jpg" },
  { tmdbId: 131488, title: "The Empress", year: 2022, posterPath: "/9AWkNkZHwNLuM6H5u6dToioHMAI.jpg" },
  { tmdbId: 335981, title: "Cunk on Cinema", year: 2026, posterPath: "/zrrRRvavkLQupkC6aEkdA8sX4E8.jpg" },
  { tmdbId: 293610, title: "Doctor X: Mafia in White", year: 2026, posterPath: "/nDDVzQfv95PGwj9nV2fJvUrkcvU.jpg" },
  { tmdbId: 288120, title: "Vienna Game", year: 2026, posterPath: "/eX6E7u6AicwNsMAZ2lm8zFM8lz2.jpg" },
  { tmdbId: 332839, title: "The Law of Beasts", year: 2026, posterPath: "/u7hQSvHz05x3Z6avbLDDhGuKgE8.jpg" },
  { tmdbId: 249565, title: "The Good Daughter", year: 2026, posterPath: "/qJPvyo9Pxz3MQndd3tKSocLz1Nt.jpg" },
  { tmdbId: 1489, title: "Jimmy Kimmel Live!", year: 2003, posterPath: "/bGB6bEbG4qL22C1SFupkdAxYC9i.jpg" },
  { tmdbId: 303044, title: "Campus Drivers", year: 2026, posterPath: "/kTgV6VLp70QOBpCZqvEuTWAA4Ng.jpg" },
].map((title) => ({
  ...title,
  mediaType: "tv",
  overview: "",
  backdropPath: null,
  voteAverage: null,
  ...({
    85077: { genreIds: [18, 10751] },
    259909: { genreIds: [18, 80] },
    37854: { genreIds: [16, 10759] },
    2190: { genreIds: [16, 35] },
  }[title.tmdbId] ?? {}),
}));

/**
 * The two extra browse rows.
 *
 * Different titles from the shelf on purpose: three rows sharing one fixture set
 * would photograph as one list repeated three times, and the row headings would
 * then be the only thing the evidence proved. These are real TMDB titles with
 * real poster paths, chosen once from a live `/movie/upcoming` and
 * `/tv/on_the_air` response — the list is deterministic from here on.
 */
export const FILMS_UPCOMING_FIXTURES = [
  { tmdbId: 1368337, title: "The Odyssey", year: 2026, posterPath: "/5rhTDKUhPYvpdQIijFIs5VoWsON.jpg" },
  { tmdbId: 1003596, title: "Avengers: Doomsday", year: 2026, posterPath: "/1zqWkLwC1zLBBBtIWzmkmWeMWnT.jpg" },
  { tmdbId: 1300968, title: "The Hunger Games: Sunrise on the Reaping", year: 2026, posterPath: "/j1MNyNNgNQL6f27cb3m3uKaPKd6.jpg" },
  { tmdbId: 1567605, title: "Ebenezer", year: 2026, posterPath: "/6H2N59jJW1hZEzn2ZdrMvJw5vNI.jpg" },
  { tmdbId: 1263337, title: "Heart of the Beast", year: 2026, posterPath: "/6sYemVUn79UPKz1ZsSG6kPU4RVy.jpg" },
  { tmdbId: 1400837, title: "Other Mommy", year: 2026, posterPath: "/fGRNCssTRrhYZxNzykGGCoMsAVq.jpg" },
  { tmdbId: 1286656, title: "I Play Rocky", year: 2026, posterPath: "/xE5tY3lppZUyG7WKKThsuYHuAHr.jpg" },
  { tmdbId: 1185344, title: "The Beast", year: 2026, posterPath: "/ocg5JfJP19fodcv5uQUApkmZMdI.jpg" },
  { tmdbId: 1084409, title: "A Talent for Murder", year: 2026, posterPath: "/mstDPKNKgSGFvVFVdfzeMNkcyw2.jpg" },
  { tmdbId: 1423191, title: "Resident Evil", year: 2026, posterPath: "/gAgWJhUSQWCgtKR8170nMkYlBda.jpg" },
  { tmdbId: 1381071, title: "Godzilla Minus Zero", year: 2026, posterPath: "/hSmIJluOJmTWvJs4d7kHRxjc8s8.jpg" },
  { tmdbId: 1339713, title: "Obsession", year: 2026, posterPath: "/bRwnj8WEKBCvmfeUNOukJPwB43K.jpg" },
].map((title) => ({
  ...title,
  mediaType: "movie",
  overview: "",
  backdropPath: null,
  voteAverage: null,
  ...({
    1368337: { genreIds: [878, 12] },
    1003596: { genreIds: [878, 28] },
  }[title.tmdbId] ?? {}),
}));

export const SERIES_ON_AIR_FIXTURES = [
  { tmdbId: 84773, title: "The Lord of the Rings: The Rings of Power", year: 2022, posterPath: "/bMXWXKM9ydUmMTNvDnYo9QtCBRt.jpg", seasonCount: 2, genres: ["Sci-Fi & Fantasy", "Drama"], genreIds: [10765, 18] },
  { tmdbId: 247718, title: "MobLand", year: 2025, posterPath: "/5Xc7WpWsgflfgEMoBlf9TmWhfbH.jpg" },
  { tmdbId: 456, title: "The Simpsons", year: 1989, posterPath: "/tf0CUEynk6GfmrlHIQKQ5mfFP5P.jpg" },
  { tmdbId: 1416, title: "Grey's Anatomy", year: 2005, posterPath: "/gO8Fo47KV1opiutRDdBS5jclTQB.jpg" },
  { tmdbId: 213375, title: "VisionQuest", year: 2026, posterPath: "/WGyAyBPncfuu8MZhLY9RtfZPM0.jpg", genres: ["Sci-Fi & Fantasy", "Drama"], genreIds: [10765, 18] },
  { tmdbId: 291507, title: "The Body", year: 2026, posterPath: "/195kCuy2RqGaEAZDDpGTx7gBUBZ.jpg" },
  { tmdbId: 279246, title: "The Remarried Empress", year: 2026, posterPath: "/zn3IXZzGavH3qle3o3g1r32eXDy.jpg" },
  { tmdbId: 37678, title: "The Voice", year: 2011, posterPath: "/7ah1WExcMkzbq7sARCTmcC23tBr.jpg" },
  { tmdbId: 59941, title: "The Tonight Show Starring Jimmy Fallon", year: 2014, posterPath: "/1N4o5PmmqhlVDrcdJ2RlCFWbLGX.jpg" },
  { tmdbId: 33238, title: "Running Man", year: 2010, posterPath: "/2Wmmu1MkqxJ48J7aySET9EKEjXz.jpg" },
  { tmdbId: 22980, title: "Watch What Happens Live with Andy Cohen", year: 2009, posterPath: "/onSD9UXfJwrMXWhq7UY7hGF2S1h.jpg" },
  { tmdbId: 254630, title: "12 12 12", year: 2026, posterPath: "/8q6BvFQuKM1Rud4E9NQDaMGy9EL.jpg" },
].map((title) => ({ ...title, mediaType: "tv", overview: "", backdropPath: null, voteAverage: null }));

/**
 * The extra genre cuts and Christmas rows the expanded browse evidence
 * photographs.
 *
 * The top-rated and hidden-gems fixtures share no title with the popular rail
 * on purpose: sibling rails dedupe in draw order, so a shared title would
 * silently shorten the later rail. The posters are real TMDB paths checked once;
 * the ids repeat the row ids `src/lib/genres.ts` and `src/lib/seasons.ts` build,
 * so a drift shows up as a missing rail in the capture.
 */
export const GENRE_CUT_FIXTURES = [
  { tmdbId: 1124, mediaType: "movie", title: "The Prestige", year: 2006, posterPath: "/Ag2B2KHKQPukjH7WutmgnnSNurZ.jpg", genres: ["Science Fiction", "Drama"], genreIds: [878, 18] },
  { tmdbId: 9693, mediaType: "movie", title: "Children of Men", year: 2006, posterPath: "/k9IAS4TehZFcKi4HVByxZNPfqex.jpg", genres: ["Science Fiction", "Thriller"], genreIds: [878, 53] },
  { tmdbId: 17431, mediaType: "movie", title: "Moon", year: 2009, posterPath: "/35IU0Mq0zFsN1mYwDGts5mKc77n.jpg", genres: ["Science Fiction", "Drama"], genreIds: [878, 18] },
  { tmdbId: 300668, mediaType: "movie", title: "Annihilation", year: 2018, posterPath: "/4YRplSk6BhH6PRuE9gfyw9byUJ6.jpg", genres: ["Science Fiction", "Horror"], genreIds: [878, 27] },
  { tmdbId: 49047, mediaType: "movie", title: "Gravity", year: 2013, posterPath: "/kZ2nZw8D681aphje8NJi8EfbL1U.jpg", genres: ["Science Fiction", "Thriller"], genreIds: [878, 53] },
  { tmdbId: 264660, mediaType: "movie", title: "Ex Machina", year: 2015, posterPath: "/dmJW8IAKHKxFNiUnoDR7JfsK7Rp.jpg", genres: ["Science Fiction", "Thriller"], genreIds: [878, 53] },
  { tmdbId: 95396, mediaType: "tv", title: "Severance", year: 2022, posterPath: "/pPHpeI2X1qEd1CS1SeyrdhZ4qnT.jpg", genres: ["Sci-Fi & Fantasy", "Drama"], genreIds: [10765, 18] },
  { tmdbId: 70523, mediaType: "tv", title: "Dark", year: 2017, posterPath: "/wiiyc3m6HKaQhFBYeuM7ySCNQsG.jpg", genres: ["Sci-Fi & Fantasy", "Mystery"], genreIds: [10765, 9648] },
  { tmdbId: 42009, mediaType: "tv", title: "Black Mirror", year: 2011, posterPath: "/seN6rRfN0I6n8iDXjlSMk1QjNcq.jpg", genres: ["Sci-Fi & Fantasy", "Drama"], genreIds: [10765, 18] },
  { tmdbId: 63639, mediaType: "tv", title: "The Expanse", year: 2015, posterPath: "/8djpxDeWpINnGhjpFXQjnBe6zbx.jpg", genres: ["Sci-Fi & Fantasy", "Drama"], genreIds: [10765, 18] },
  { tmdbId: 57243, mediaType: "tv", title: "Doctor Who", year: 2005, posterPath: "/lHfmc6d8pOVFrD0eOKPiDbjeucG.jpg", genres: ["Sci-Fi & Fantasy", "Action & Adventure"], genreIds: [10765, 10759] },
  { tmdbId: 81349, mediaType: "tv", title: "Devs", year: 2020, posterPath: "/uv63iNWOh69bSJYJQZjiX6n8B3m.jpg", genres: ["Sci-Fi & Fantasy", "Drama"], genreIds: [10765, 18] },
].map((title) => ({ ...title, overview: "", backdropPath: null, voteAverage: null }));

export const SEASONAL_FIXTURES = [
  { tmdbId: 771, mediaType: "movie", title: "Home Alone", year: 1990, posterPath: "/onTSipZ8R3bliBdKfPtsDuHTdlL.jpg" },
  { tmdbId: 10719, mediaType: "movie", title: "Elf", year: 2003, posterPath: "/oOleziEempUPu96jkGs0Pj6tKxj.jpg" },
  { tmdbId: 5255, mediaType: "movie", title: "The Polar Express", year: 2004, posterPath: "/eOoCzH0MqeGr2taUZO4SwG416PF.jpg" },
  { tmdbId: 508965, mediaType: "movie", title: "Klaus", year: 2019, posterPath: "/q125RHUDgR4gjwh1QkfYuJLYkL.jpg" },
  { tmdbId: 508, mediaType: "movie", title: "Love Actually", year: 2003, posterPath: "/7QPeVsr9rcFU9Gl90yg0gTOTpVv.jpg" },
  { tmdbId: 360920, mediaType: "movie", title: "The Grinch", year: 2018, posterPath: "/Al7DMUp8bqUN4JwXVNxfJYyv5cH.jpg" },
  { tmdbId: 562, mediaType: "movie", title: "Die Hard", year: 1988, posterPath: "/7Bjd8kfmDSOzpmhySpEhkUyK2oH.jpg" },
  { tmdbId: 1581, mediaType: "movie", title: "The Holiday", year: 2006, posterPath: "/h1ITOpvJN3Tw4Sy60w2QTfYMvdd.jpg" },
  { tmdbId: 11395, mediaType: "movie", title: "The Santa Clause", year: 1994, posterPath: "/hvV2rI60qOYELT7tHHLpxtafnBZ.jpg" },
  { tmdbId: 155631, mediaType: "tv", title: "The Santa Clauses", year: 2022, posterPath: "/fWTQBoKfGdn6n2UaD7TQp9WxeHO.jpg" },
  { tmdbId: 95612, mediaType: "tv", title: "Home for Christmas", year: 2019, posterPath: "/y6a5DxPZnwnt8IvDr4qnCSPh66h.jpg" },
  { tmdbId: 111625, mediaType: "tv", title: "Dash & Lily", year: 2020, posterPath: "/eqBW1sqUxtOf1arBUAWNPJP5msD.jpg" },
  { tmdbId: 321777, mediaType: "tv", title: "A Christmas Carol", year: 2019, posterPath: "/jVt8wyiVxmqozjTcNIIK64REp2H.jpg" },
  { tmdbId: 114649, mediaType: "tv", title: "How to Ruin Christmas", year: 2020, posterPath: "/shXZvITyeSbiH55UaUyp3ZMCBNp.jpg" },
  { tmdbId: 94587, mediaType: "tv", title: "Merry Happy Whatever", year: 2019, posterPath: "/u13IRqOMXLZ4G7xrwosgUV8KJAj.jpg" },
].map((title) => ({ ...title, overview: "", backdropPath: null, voteAverage: null }));

/**
 * The eight genre rows the capture photographs: two cuts per kind on top of the
 * original popular/upcoming pair. The extra cuts are optional in the seam, so
 * each needs at least three titles to survive the thin-rail drop.
 */
const ALL_FIXTURES = [
  ...SHELF_FIXTURES,
  ...FILMS_UPCOMING_FIXTURES,
  ...SERIES_ON_AIR_FIXTURES,
  ...GENRE_CUT_FIXTURES,
  ...SEASONAL_FIXTURES,
];
const fixture = (tmdbId) => ALL_FIXTURES.find((title) => title.tmdbId === tmdbId);

export const SCI_FI_POPULAR_FILMS = [438631, 624860, 634649].map(fixture).filter(Boolean);
export const SCI_FI_POPULAR_SERIES = [84773].map(fixture).filter(Boolean);
export const SCI_FI_UPCOMING_FILMS = [1368337, 1003596].map(fixture).filter(Boolean);
// Only VisionQuest is dated forward. Rings of Power is 2022, and putting it on a
// "coming soon" rail beside its own popular rail would make the screenshot an
// argument against the copy rather than for it.
export const SCI_FI_UPCOMING_SERIES = [213375].map(fixture).filter(Boolean);
export const SCI_FI_TOP_RATED_FILMS = [1124, 9693, 17431].map(fixture).filter(Boolean);
export const SCI_FI_TOP_RATED_SERIES = [95396, 70523, 42009].map(fixture).filter(Boolean);
export const SCI_FI_HIDDEN_GEMS_FILMS = [300668, 49047, 264660].map(fixture).filter(Boolean);
export const SCI_FI_HIDDEN_GEMS_SERIES = [63639, 57243, 81349].map(fixture).filter(Boolean);

// Christmas only: the row ids are the literals `src/lib/seasons.ts` builds. The
// preview on the default browse page reads the popular film row; the page's
// other three rails are its top-rated pair and popular series.
export const CHRISTMAS_POPULAR_FILMS = [771, 10719, 5255, 508965, 508, 360920].map(fixture).filter(Boolean);
export const CHRISTMAS_TOP_RATED_FILMS = [562, 1581, 11395].map(fixture).filter(Boolean);
export const CHRISTMAS_POPULAR_SERIES = [155631, 95612, 111625].map(fixture).filter(Boolean);
export const CHRISTMAS_TOP_RATED_SERIES = [321777, 114649, 94587].map(fixture).filter(Boolean);

/**
 * The title page's discovery rails, keyed by the row id the metadata seam
 * builds.
 *
 * These are fixtures, not claims about TMDB's recommendations: the capture must
 * not depend on what a live similar/person endpoint returns today. They reuse
 * the shelf objects so every poster is a real TMDB path and the rich detail on
 * the page's own title survives the write. The person ids are the ones in the
 * fixture payloads above; a mismatch would show up as a missing rail.
 */
export const TITLE_RAIL_FIXTURES = {
  "similar:movie:634649": [284053, 580489, 566525, 791373].map(fixture).filter(Boolean),
  "person:1136406:cast": [634649, 284053, 580489, 512195].map(fixture).filter(Boolean),
  "person:1168051:crew": [634649, 566525, 284053, 438631].map(fixture).filter(Boolean),
  "similar:tv:85077": [84773, 213375, 254630, 279246].map(fixture).filter(Boolean),
  "person:1573670:cast": [85077, 37854, 84773].map(fixture).filter(Boolean),
  "person:1573671:crew": [85077, 84773, 213375, 456].map(fixture).filter(Boolean),
};

/**
 * Season payloads, for the season page's evidence.
 *
 * These are what `/tv/{id}/season/{n}` returns, already parsed into the app's
 * own shape — the seed writes cached payloads, so nothing re-parses them. Three
 * are cached here because their states are photographed: an empty season
 * (specials), a populated one, and a currently-airing one with unaired
 * episodes. Seasons 2 and 3 are deliberately **not** cached: the first proves
 * the one-call fetch path, the second the cold failure.
 *
 * The air dates are relative to the run so "unaired" cannot expire: a fixture
 * dated next week is still next week in two years.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
function daysFromNow(offset) {
  return new Date(Date.now() + offset * DAY_MS).toISOString().slice(0, 10);
}

export const SEASON_FIXTURES = [
  {
    tmdbId: 85077,
    season: {
      seasonNumber: 0,
      name: "Specials",
      overview: "Round tables, readings and behind-the-scenes specials.",
      posterPath: null,
      airDate: "2017-09-01",
      episodes: [],
    },
  },
  {
    tmdbId: 85077,
    season: {
      seasonNumber: 1,
      name: "Season 1",
      overview:
        "A carpenter in Roman-occupied Galilee gathers a handful of ordinary people, and nothing about them stays ordinary.",
      posterPath: "/z5aVnxOQzrLhP2QXd605vVMDWlD.jpg",
      airDate: "2019-04-21",
      // Real still paths, so the row art in the evidence is TMDB's own; the
      // overviews are short paraphrases, because the verify seed is fixture
      // data, not a copy of the payload.
      episodes: [
        {
          number: 1,
          name: "I Have Called You by Name",
          airDate: "2019-04-21",
          runtimeMinutes: 54,
          stillPath: "/eOJOHuAVF8n01jZGKuD8e5f3otL.jpg",
          overview:
            "Two brothers struggle with their tax debts to Rome while a woman in the Red Quarter wrestles with her own.",
        },
        {
          number: 2,
          name: "Shabbat",
          airDate: "2019-04-21",
          runtimeMinutes: 42,
          stillPath: "/4eSOVXHLoBRukvkedJn4gb83FCO.jpg",
          overview:
            "Matthew validates Simon's claims with Praetor Quintus, and Nicodemus investigates a reported miracle.",
        },
        {
          number: 3,
          name: "Jesus Loves the Little Children",
          airDate: "2019-04-21",
          runtimeMinutes: 50,
          stillPath: "/vakhgGj5qIPoBz30DHBAsGpdTrh.jpg",
          overview:
            "Jesus befriends and teaches a group of children who discover His camp on the outskirts of town.",
        },
        {
          number: 4,
          name: "The Rock on Which It Is Built",
          airDate: "2019-04-21",
          runtimeMinutes: 49,
          stillPath: "/7nr0gddCMIYTIT6OtAETG0HkEs2.jpg",
          overview:
            "With his family under threat from Rome, Simon spends one last night fishing in a desperate attempt to save them.",
        },
        {
          number: 5,
          name: "The Wedding Gift",
          airDate: "2019-11-26",
          runtimeMinutes: 47,
          stillPath: "/xxLuinhtXhvYKriS5F4KGbmj5TF.jpg",
          overview:
            "Nicodemus interrogates John the Baptizer while Jesus and his disciples travel to Samaria.",
        },
        {
          number: 6,
          name: "Indescribable Compassion",
          airDate: "2019-11-26",
          runtimeMinutes: 53,
          stillPath: "/uv3UvEDfLB0PomuBQBRB493z1SH.jpg",
          overview:
            "After witnessing a healing on the road to Capernaum, a Roman centurion seeks out Jesus.",
        },
        {
          number: 7,
          name: "Invitations",
          airDate: "2019-11-26",
          runtimeMinutes: 51,
          stillPath: "/endRXmg12QtiuoB4O70LzZLXNMi.jpg",
          overview:
            "Matthew struggles to reconcile the miracles he has witnessed with his own past.",
        },
        {
          number: 8,
          name: "I Am He",
          airDate: "2019-11-26",
          runtimeMinutes: 56,
          stillPath: "/3Zp4mSEZ51sGRdaS0TZUmfizcn1.jpg",
          overview:
            "Jesus and His students complete their preparations and leave for the festival in Jerusalem.",
        },
      ],
    },
  },
  {
    tmdbId: 85077,
    season: {
      seasonNumber: 5,
      name: "Season 5",
      overview: "The road to Jerusalem, and the week that changes everything.",
      posterPath: "/AobxCDBPhzV5rgNapLTVGb6Crir.jpg",
      airDate: "2025-06-15",
      episodes: [
        {
          number: 1,
          name: "The Entry",
          airDate: daysFromNow(-35),
          runtimeMinutes: 52,
          stillPath: "/pNA0JpayFCJD0ErmUvPTwu0oMqH.jpg",
          overview: "Jesus rides into the holy city as king, while the rulers turn against Him.",
        },
        {
          number: 2,
          name: "The Temple",
          airDate: daysFromNow(-28),
          runtimeMinutes: 49,
          stillPath: "/hmMZe6BQK6NSqC0l9hcCMrpw8As.jpg",
          overview: "Why kill Jesus when Rome can do it for you? The High Priest begins to scheme.",
        },
        {
          number: 3,
          name: "The Anointing",
          airDate: daysFromNow(-21),
          runtimeMinutes: 51,
          stillPath: "/qE1nvR8iZ4gV9hbvXdbDwJ52rM0.jpg",
          overview: "Jesus preaches one last time to the Passover crowd.",
        },
        {
          number: 4,
          name: "The Table",
          airDate: daysFromNow(-14),
          runtimeMinutes: 55,
          stillPath: "/svlixBgJjfCRZH1LsGimkyqU5vE.jpg",
          overview: "Afraid of public outcry, Caiaphas resolves to arrest Jesus quietly.",
        },
        {
          number: 5,
          name: "The Garden",
          airDate: daysFromNow(-7),
          runtimeMinutes: 48,
          stillPath: "/qtF0JRqbwp2BckK0QLD4mn6OBkA.jpg",
          overview: "The decision to arrest Jesus leads to a fiery debate among the council.",
        },
        {
          // Aired, with a still and no synopsis: the episode page's
          // "Synopsis not available." state, photographed on purpose.
          number: 6,
          name: "The Trial",
          airDate: daysFromNow(0),
          runtimeMinutes: 58,
          stillPath: "/pkPQN73QggcKyA8nGlr4DHmjjs7.jpg",
          overview: null,
        },
        // Next week and the week after: the muted, dated future the list keeps.
        { number: 7, name: "The Road", airDate: daysFromNow(7), runtimeMinutes: null, overview: null },
        { number: 8, name: "The Morning", airDate: daysFromNow(14), runtimeMinutes: null, overview: null },
      ],
    },
  },
];

/** Writes one row's snapshot and its titles in one transaction. */
function writeRow({ dbPath, rowId, titles, fetchedAt }) {
  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");

  // Drizzle's timestamp mode stores seconds, not milliseconds.
  const seconds = Math.floor(fetchedAt.getTime() / 1000);
  const upsertTitle = sqlite.prepare(
    `insert into media_cache (tmdb_id, media_type, payload, fetched_at)
     values (?, ?, ?, ?)
     on conflict (tmdb_id, media_type) do update set payload = excluded.payload, fetched_at = excluded.fetched_at`,
  );
  const upsertShelf = sqlite.prepare(
    `insert into shelf (id, items, fetched_at) values (?, ?, ?)
     on conflict (id) do update set items = excluded.items, fetched_at = excluded.fetched_at`,
  );

  sqlite.transaction(() => {
    for (const title of titles) {
      upsertTitle.run(title.tmdbId, title.mediaType, JSON.stringify(title), seconds);
    }
    const items = JSON.stringify(titles.map(({ tmdbId, mediaType }) => ({ tmdbId, mediaType })));
    upsertShelf.run(rowId, items, seconds);
  })();

  sqlite.close();
  return titles.length;
}

export function seedShelf({ dbPath = DB_PATH, titles = SHELF_FIXTURES, fetchedAt = new Date() } = {}) {
  const count = writeRow({ dbPath, rowId: "trending-week", titles, fetchedAt });
  return { titles: count };
}

/**
 * Cached season payloads, written the way `writeSeason` writes them.
 *
 * Only the seasons whose states are photographed are here. Seasons 2 and 3 of
 * the fixture series deliberately have no row: the first proves the one-call
 * fetch path, the second the cold failure. Re-seeding therefore must not
 * create them — it upserts these three and leaves everything else alone.
 */
export function seedSeasons({ dbPath = DB_PATH, rows = SEASON_FIXTURES, fetchedAt = new Date() } = {}) {
  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");

  const seconds = Math.floor(fetchedAt.getTime() / 1000);
  const upsert = sqlite.prepare(
    `insert into season_cache (tmdb_id, media_type, season_number, payload, fetched_at)
     values (?, 'tv', ?, ?, ?)
     on conflict (tmdb_id, media_type, season_number) do update set payload = excluded.payload, fetched_at = excluded.fetched_at`,
  );

  sqlite.transaction(() => {
    for (const row of rows) {
      upsert.run(row.tmdbId, row.season.seasonNumber, JSON.stringify(row.season), seconds);
    }
  })();

  sqlite.close();
  return { seasons: rows.length };
}

/**
 * Every browse row, for the `/browse` evidence.
 *
 * The fixed row ids are the literals `src/server/metadata/tmdb.ts` writes in TS
 * and the genre ids are the ones `src/lib/genres.ts` builds; the script can
 * import neither, so a mismatch shows up as an empty row in the capture, which
 * is what the row assertion is for.
 */
export function seedRows({ dbPath = DB_PATH, fetchedAt = new Date() } = {}) {
  const counts = {
    // The filtered editions first. `TRENDING_MOVIE_FIXTURES` and
    // `TRENDING_TV_FIXTURES` are the card half of `SHELF_FIXTURES` and share
    // their tmdb ids, so writing the full set last is what leaves the rich TV
    // details (cast, seasons) in `media_cache`. The other way round, "popular
    // series" overwrote The Chosen with a card and the title page had no season
    // list to show.
    "trending-movie-week": writeRow({
      dbPath,
      rowId: "trending-movie-week",
      titles: TRENDING_MOVIE_FIXTURES,
      fetchedAt,
    }),
    "trending-tv-week": writeRow({
      dbPath,
      rowId: "trending-tv-week",
      titles: TRENDING_TV_FIXTURES,
      fetchedAt,
    }),
    "films-upcoming": writeRow({ dbPath, rowId: "films-upcoming", titles: FILMS_UPCOMING_FIXTURES, fetchedAt }),
    "series-on-air": writeRow({ dbPath, rowId: "series-on-air", titles: SERIES_ON_AIR_FIXTURES, fetchedAt }),
    // The genre evidence. These reuse the same fixture objects as the fixed rows,
    // so no cache payload is degraded; `trending-week` is still written last
    // because it is the full set the title-page evidence reads.
    "genre:movie:878:popular": writeRow({
      dbPath,
      rowId: "genre:movie:878:popular",
      titles: SCI_FI_POPULAR_FILMS,
      fetchedAt,
    }),
    "genre:tv:10765:popular": writeRow({
      dbPath,
      rowId: "genre:tv:10765:popular",
      titles: SCI_FI_POPULAR_SERIES,
      fetchedAt,
    }),
    "genre:movie:878:upcoming": writeRow({
      dbPath,
      rowId: "genre:movie:878:upcoming",
      titles: SCI_FI_UPCOMING_FILMS,
      fetchedAt,
    }),
    "genre:tv:10765:upcoming": writeRow({
      dbPath,
      rowId: "genre:tv:10765:upcoming",
      titles: SCI_FI_UPCOMING_SERIES,
      fetchedAt,
    }),
    "genre:movie:878:top-rated": writeRow({
      dbPath,
      rowId: "genre:movie:878:top-rated",
      titles: SCI_FI_TOP_RATED_FILMS,
      fetchedAt,
    }),
    "genre:tv:10765:top-rated": writeRow({
      dbPath,
      rowId: "genre:tv:10765:top-rated",
      titles: SCI_FI_TOP_RATED_SERIES,
      fetchedAt,
    }),
    "genre:movie:878:hidden-gems": writeRow({
      dbPath,
      rowId: "genre:movie:878:hidden-gems",
      titles: SCI_FI_HIDDEN_GEMS_FILMS,
      fetchedAt,
    }),
    "genre:tv:10765:hidden-gems": writeRow({
      dbPath,
      rowId: "genre:tv:10765:hidden-gems",
      titles: SCI_FI_HIDDEN_GEMS_SERIES,
      fetchedAt,
    }),
    // The Christmas rows: the seasonal page draws all four, and the default
    // browse preview reads the popular film row while Christmas is active.
    "season:christmas:movie:popular": writeRow({
      dbPath,
      rowId: "season:christmas:movie:popular",
      titles: CHRISTMAS_POPULAR_FILMS,
      fetchedAt,
    }),
    "season:christmas:tv:popular": writeRow({
      dbPath,
      rowId: "season:christmas:tv:popular",
      titles: CHRISTMAS_POPULAR_SERIES,
      fetchedAt,
    }),
    "season:christmas:movie:top-rated": writeRow({
      dbPath,
      rowId: "season:christmas:movie:top-rated",
      titles: CHRISTMAS_TOP_RATED_FILMS,
      fetchedAt,
    }),
    "season:christmas:tv:top-rated": writeRow({
      dbPath,
      rowId: "season:christmas:tv:top-rated",
      titles: CHRISTMAS_TOP_RATED_SERIES,
      fetchedAt,
    }),
    // The title rails are written before `trending-week` so the full fixture
    // objects are the last word in `media_cache`; otherwise a card-only rail
    // entry could strip the page it points at.
    ...Object.fromEntries(
      Object.entries(TITLE_RAIL_FIXTURES).map(([rowId, titles]) => [
        rowId,
        writeRow({ dbPath, rowId, titles, fetchedAt }),
      ]),
    ),
    "trending-week": writeRow({ dbPath, rowId: "trending-week", titles: SHELF_FIXTURES, fetchedAt }),
  };
  const titleRailCount = Object.keys(TITLE_RAIL_FIXTURES).length;

  // The season rows ride every re-seed: the title page's season list and the
  // three photographed season states must exist together, or a re-seed after a
  // settings save would leave the season page with nothing to open.
  seedSeasons({ dbPath, fetchedAt });

  return {
    // `rows` keeps meaning the browse rows the old assertion counts; the title
    // rails are their own table of contents and are reported separately.
    rows: Object.keys(counts).length - titleRailCount,
    titles: Object.values(counts).reduce((total, n) => total + n, 0),
    titleRails: titleRailCount,
  };
}

/**
 * Drop one row's snapshot, so the next read has to ask upstream.
 *
 * The capture's TMDB root points at a stub that answers search and detail and
 * nothing else, so a row with no snapshot is a row that fails — which is how the
 * "one rail failed while its siblings render" state is produced without an
 * unreachable network. The titles stay in `media_cache`, so nothing else moves.
 */
export function clearRow({ dbPath = DB_PATH, rowId } = {}) {
  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
  const result = sqlite.prepare("delete from shelf where id = ?").run(rowId);
  sqlite.close();
  return { cleared: result.changes };
}

/**
 * The admin's id, so a seeded request can carry the name the list resolves.
 *
 * `requested_by` is a user id with no foreign key — the auth table belongs to
 * better-auth — so the fixture has to read the id the setup created rather than
 * invent one.
 */
export function readAdminUserId({ dbPath = DB_PATH } = {}) {
  const sqlite = new Database(dbPath, { readonly: true });
  const row = sqlite.prepare("select id from user where role = 'admin' order by created_at limit 1").get();
  sqlite.close();
  return row?.id ?? null;
}

/**
 * Wipe the request rows, so the list fixture is exactly the rows the capture
 * seeded rather than those plus whatever the chip flips wrote a moment earlier.
 *
 * The flip proof and the list proof run in one session against one database; the
 * flips are real requests through the real route, so without this the list would
 * grow to seven and the "newest first" assertion would read someone else's rows.
 */
export function clearRequests({ dbPath = DB_PATH } = {}) {
  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
  const result = sqlite.prepare('delete from "request"').run();
  sqlite.close();
  return { cleared: result.changes };
}

/**
 * Lane 2's rows, for the four chip states and the list.
 *
 * A request row is the only thing that makes a title page know something was
 * asked for, so the fixtures are the product's states written the way the store
 * writes them: seconds, an `arr_id` only where arr proved one, and `last_error`
 * already an enum id rather than a sentence.
 *
 * `createdAt` is given per row so the list's newest-first order is a fixture, not
 * a race between inserts inside the same second.
 */
export function seedRequests({ dbPath = DB_PATH, rows, requestedBy = null } = {}) {
  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");

  const insert = sqlite.prepare(
        `insert into "request"
       (id, media_type, tmdb_id, arr_id, status, status_checked_at, status_stale, last_error, requested_by, created_at, updated_at, estimated_bytes, quality_profile_id)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     on conflict (media_type, tmdb_id) do update set
       arr_id = excluded.arr_id,
       status = excluded.status,
       status_checked_at = excluded.status_checked_at,
       status_stale = excluded.status_stale,
       last_error = excluded.last_error,
       requested_by = excluded.requested_by,
       created_at = excluded.created_at,
       updated_at = excluded.updated_at,
       estimated_bytes = excluded.estimated_bytes,
       quality_profile_id = excluded.quality_profile_id`,
  );

  const seconds = (date) => (date ? Math.floor(date.getTime() / 1000) : null);

  sqlite.transaction(() => {
    for (const [index, row] of rows.entries()) {
      const createdAt = row.createdAt ?? new Date();
      insert.run(
        row.id ?? `seed-request-${index}`,
        row.mediaType,
        row.tmdbId,
        row.arrId ?? null,
        row.status ?? "requested",
        seconds(row.checkedAt ?? null),
        row.stale ? 1 : 0,
        row.lastError ?? null,
        row.requestedBy ?? requestedBy,
                seconds(createdAt),
        seconds(createdAt),
        row.estimatedBytes ?? null,
        row.qualityProfileId ?? null,
      );
    }
  })();

  sqlite.close();
  return { rows: rows.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = seed();
  process.stdout.write(
    `[requester] verify database seeded: ${result.dbPath} (${result.tables} tables, ${result.users} users)\n`,
  );
}