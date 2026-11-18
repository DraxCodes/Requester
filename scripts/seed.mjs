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
    cast: [
      { name: "Tom Holland", character: "Peter Parker" },
      { name: "Zendaya", character: "MJ" },
      { name: "Benedict Cumberbatch", character: "Doctor Strange" },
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
  { tmdbId: 475557, mediaType: "movie", title: "Joker", year: 2019, posterPath: "/udDclJoHjfjb8Ekgsd4FDteOkCU.jpg" },
].map((title) => ({
  overview: "",
  backdropPath: null,
  voteAverage: null,
  ...title,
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
].map((title) => ({ ...title, mediaType: "movie", overview: "", backdropPath: null, voteAverage: null }));

export const SERIES_ON_AIR_FIXTURES = [
  { tmdbId: 84773, title: "The Lord of the Rings: The Rings of Power", year: 2022, posterPath: "/bMXWXKM9ydUmMTNvDnYo9QtCBRt.jpg", seasonCount: 2, genres: ["Fantasy", "Drama"] },
  { tmdbId: 247718, title: "MobLand", year: 2025, posterPath: "/5Xc7WpWsgflfgEMoBlf9TmWhfbH.jpg" },
  { tmdbId: 456, title: "The Simpsons", year: 1989, posterPath: "/tf0CUEynk6GfmrlHIQKQ5mfFP5P.jpg" },
  { tmdbId: 1416, title: "Grey's Anatomy", year: 2005, posterPath: "/gO8Fo47KV1opiutRDdBS5jclTQB.jpg" },
  { tmdbId: 213375, title: "VisionQuest", year: 2026, posterPath: "/WGyAyBPncfuu8MZhLY9RtfZPM0.jpg" },
  { tmdbId: 291507, title: "The Body", year: 2026, posterPath: "/195kCuy2RqGaEAZDDpGTx7gBUBZ.jpg" },
  { tmdbId: 279246, title: "The Remarried Empress", year: 2026, posterPath: "/zn3IXZzGavH3qle3o3g1r32eXDy.jpg" },
  { tmdbId: 37678, title: "The Voice", year: 2011, posterPath: "/7ah1WExcMkzbq7sARCTmcC23tBr.jpg" },
  { tmdbId: 59941, title: "The Tonight Show Starring Jimmy Fallon", year: 2014, posterPath: "/1N4o5PmmqhlVDrcdJ2RlCFWbLGX.jpg" },
  { tmdbId: 33238, title: "Running Man", year: 2010, posterPath: "/2Wmmu1MkqxJ48J7aySET9EKEjXz.jpg" },
  { tmdbId: 22980, title: "Watch What Happens Live with Andy Cohen", year: 2009, posterPath: "/onSD9UXfJwrMXWhq7UY7hGF2S1h.jpg" },
  { tmdbId: 254630, title: "12 12 12", year: 2026, posterPath: "/8q6BvFQuKM1Rud4E9NQDaMGy9EL.jpg" },
].map((title) => ({ ...title, mediaType: "tv", overview: "", backdropPath: null, voteAverage: null }));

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
 * Every browse row, for the `/browse` evidence.
 *
 * The row ids are the literals `src/server/metadata/tmdb.ts` writes in TS (the
 * script cannot import it); a mismatch shows up as an empty row in the capture,
 * which is what the row assertion is for.
 */
export function seedRows({ dbPath = DB_PATH, fetchedAt = new Date() } = {}) {
  const counts = {
    "trending-week": writeRow({ dbPath, rowId: "trending-week", titles: SHELF_FIXTURES, fetchedAt }),
    "films-upcoming": writeRow({ dbPath, rowId: "films-upcoming", titles: FILMS_UPCOMING_FIXTURES, fetchedAt }),
    "series-on-air": writeRow({ dbPath, rowId: "series-on-air", titles: SERIES_ON_AIR_FIXTURES, fetchedAt }),
  };

  return { rows: Object.keys(counts).length, titles: Object.values(counts).reduce((total, n) => total + n, 0) };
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
       (id, media_type, tmdb_id, arr_id, status, status_checked_at, status_stale, last_error, requested_by, created_at, updated_at)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     on conflict (media_type, tmdb_id) do update set
       arr_id = excluded.arr_id,
       status = excluded.status,
       status_checked_at = excluded.status_checked_at,
       status_stale = excluded.status_stale,
       last_error = excluded.last_error,
       requested_by = excluded.requested_by,
       created_at = excluded.created_at,
       updated_at = excluded.updated_at`,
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