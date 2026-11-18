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
  { tmdbId: 634649, mediaType: "movie", title: "Spider-Man: No Way Home", year: 2021, posterPath: "/1g0dhYtq4irTY1GPXvft6k4YLjm.jpg" },
  { tmdbId: 568124, mediaType: "movie", title: "Encanto", year: 2021, posterPath: "/4j0PNHkMr5ax3IA8tjtxcmPU3QT.jpg" },
  { tmdbId: 438631, mediaType: "movie", title: "Dune", year: 2021, posterPath: "/d5NXSklXo0qyIYkgV94XAgMIckC.jpg" },
  { tmdbId: 527774, mediaType: "movie", title: "Raya and the Last Dragon", year: 2021, posterPath: "/lPsD10PP4rgUGiGR4CCXA6iY0QQ.jpg" },
  { tmdbId: 791373, mediaType: "movie", title: "Zack Snyder's Justice League", year: 2021, posterPath: "/tnAuB8q5vv7Ax9UAEje5Xi4BXik.jpg" },
  { tmdbId: 587807, mediaType: "movie", title: "Tom & Jerry", year: 2021, posterPath: "/6KErczPBROQty7QoIsaa6wJYXZi.jpg" },
  { tmdbId: 458576, mediaType: "movie", title: "Monster Hunter", year: 2020, posterPath: "/1UCOF11QCw8kcqvce8LKOO6pimh.jpg" },
  { tmdbId: 464052, mediaType: "movie", title: "Wonder Woman 1984", year: 2020, posterPath: "/8UlWHLMpgZm9bx6QYh0NFoq67TZ.jpg" },
  { tmdbId: 284053, mediaType: "movie", title: "Thor: Ragnarok", year: 2017, posterPath: "/oSLd5GYGsiGgzDPKTwQh7wamO8t.jpg" },
  { tmdbId: 580489, mediaType: "movie", title: "Venom: Let There Be Carnage", year: 2021, posterPath: "/rjkmN1dniUHVYAtwuV3Tji7FsDO.jpg" },
  { tmdbId: 624860, mediaType: "movie", title: "The Matrix Resurrections", year: 2021, posterPath: "/8c4a8kE7PizaGQQnditMmI1xbRp.jpg" },
  { tmdbId: 566525, mediaType: "movie", title: "Shang-Chi and the Legend of the Ten Rings", year: 2021, posterPath: "/1BIoJGKbXjdFDAqUEiA2VHqkK1Z.jpg" },
  { tmdbId: 550988, mediaType: "movie", title: "Free Guy", year: 2021, posterPath: "/xmbU4JTUm8rsdtn7Y3Fcm30GpeT.jpg" },
  { tmdbId: 512195, mediaType: "movie", title: "Red Notice", year: 2021, posterPath: "/zHxB7uqSrDwynNzj0LPJW1cHoCU.jpg" },
  { tmdbId: 475557, mediaType: "movie", title: "Joker", year: 2019, posterPath: "/udDclJoHjfjb8Ekgsd4FDteOkCU.jpg" },
].map((title) => ({
  ...title,
  overview: "",
  backdropPath: null,
  voteAverage: null,
}));

export function seedShelf({ dbPath = DB_PATH, titles = SHELF_FIXTURES, fetchedAt = new Date() } = {}) {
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
    `insert into shelf (id, items, fetched_at) values ('trending-week', ?, ?)
     on conflict (id) do update set items = excluded.items, fetched_at = excluded.fetched_at`,
  );

  sqlite.transaction(() => {
    for (const title of titles) {
      upsertTitle.run(title.tmdbId, title.mediaType, JSON.stringify(title), seconds);
    }
    const items = JSON.stringify(titles.map(({ tmdbId, mediaType }) => ({ tmdbId, mediaType })));
    upsertShelf.run(items, seconds);
  })();

  sqlite.close();
  return { titles: titles.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = seed();
  process.stdout.write(
    `[requester] verify database seeded: ${result.dbPath} (${result.tables} tables, ${result.users} users)\n`,
  );
}