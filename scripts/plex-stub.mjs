import { createServer } from "node:http";

/**
 * A local stand-in for Plex, for the capture run.
 *
 * The shelf's `On Plex` tag, the season page's episode pills and the request
 * guard are the surfaces that read a third-party library while a screenshot is
 * being taken. This server answers the endpoints `src/server/library/plex.ts`
 * calls, with the shape the API probe recorded: identity is in `Guid[].id`, and
 * `includeGuids=1` is what makes a TMDB id available at all.
 *
 * The fixture deliberately owns one film, two series, and one film with no TMDB
 * GUID. The last must never be tagged, and the two unowned fixture titles on the
 * shelf must stay untagged — those are the negative half of the evidence.
 *
 * The rules also carry the two facts the media vault counts: `Genre[]` and
 * `addedAt`. One Piece is tracked in Sonarr and Breaking Bad is not, so the
 * vault's comparison has one of each rather than an empty column.
 */

const DAY_MS = 86_400_000;

const DEFAULT_SECTIONS = [
  { key: "1", type: "movie", title: "Movies" },
  { key: "2", type: "show", title: "TV Shows" },
];

function daysAgo(now, days) {
  return Math.floor((now - days * DAY_MS) / 1_000);
}

function defaultLibrary(now) {
  return {
    "1": [
      {
        ratingKey: "475557",
        type: "movie",
        title: "Joker",
        year: 2019,
        Guid: [{ id: "imdb://tt7286456" }, { id: "tmdb://475557" }],
        Genre: [{ tag: "Drama" }, { tag: "Crime" }, { tag: "Thriller" }],
        addedAt: daysAgo(now, 2),
      },
      {
        // No TMDB GUID: the parser must skip it rather than match by name.
        ratingKey: "9000",
        type: "movie",
        title: "A Local Home Video",
        year: 2004,
        Guid: [{ id: "local://9000" }],
      },
    ],
    "2": [
      {
        ratingKey: "37854",
        type: "show",
        title: "One Piece",
        year: 1999,
        leafCount: 1000,
        Guid: [{ id: "tmdb://37854" }],
        Genre: [{ tag: "Drama" }, { tag: "Adventure" }, { tag: "Fantasy" }],
        addedAt: daysAgo(now, 10),
      },
      {
        // In Plex, never added to Sonarr: the vault's comparison has one row.
        ratingKey: "1396",
        type: "show",
        title: "Breaking Bad",
        year: 2008,
        leafCount: 62,
        Guid: [{ id: "tmdb://1396" }],
        Genre: [{ tag: "Drama" }, { tag: "Crime" }, { tag: "Thriller" }],
        addedAt: daysAgo(now, 4),
      },
    ],
  };
}

/** Plays inside the seven-day window, plus one outside the thirty-day sweep. */
function defaultHistory(now) {
  const play = (id, type, parent, days) => ({
    historyKey: `/status/sessions/history/${id}`,
    type,
    viewedAt: daysAgo(now, days),
    ...(type === "movie" ? { ratingKey: parent } : { grandparentRatingKey: parent }),
  });

  return [
    play(9001, "movie", "475557", 0.2),
    play(9002, "movie", "475557", 0.6),
    play(9003, "movie", "475557", 0.9),
    play(9004, "episode", "37854", 1),
    play(9005, "episode", "37854", 2),
    play(9006, "episode", "1396", 1.5),
    play(9007, "episode", "1396", 2.5),
    play(9008, "episode", "1396", 3.5),
    play(9009, "episode", "1396", 4.5),
    // Forty days old: the sweep must not keep it.
    play(9010, "movie", "475557", 40),
  ];
}

const PAGE_SIZE = 500;

/**
 * Episodes the stub's show section holds.
 *
 * One Piece S1 is the partially owned series the season evidence opens: three
 * of the six episodes TMDB lists are here, so one row of each status can be
 * photographed on one page. `grandparentRatingKey` is the show's `ratingKey`
 * above; an episode whose series is not in the show page is dropped by the
 * parser, which is why the values must agree.
 */
const DEFAULT_EPISODES = {
  "2": [
    { ratingKey: "37854-s1e1", type: "episode", grandparentRatingKey: "37854", parentIndex: 1, index: 1 },
    { ratingKey: "37854-s1e2", type: "episode", grandparentRatingKey: "37854", parentIndex: 1, index: 2 },
    { ratingKey: "37854-s1e3", type: "episode", grandparentRatingKey: "37854", parentIndex: 1, index: 3 },
  ],
};

function json(response, status, body) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

export async function startPlexStub({
  sections = DEFAULT_SECTIONS,
  library,
  episodes = DEFAULT_EPISODES,
  history,
  token = "verify-plex-token",
} = {}) {
  const startedAt = Date.now();
  library = library ?? defaultLibrary(startedAt);
  history = history ?? defaultHistory(startedAt);
  const calls = [];
  const headers = [];

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    calls.push(`${request.method} ${url.pathname}${url.search}`);
    headers.push(request.headers);

    if (request.method !== "GET") {
      json(response, 405, { error: "method not allowed" });
      return;
    }

    const supplied = request.headers["x-plex-token"];
    if (supplied !== token) {
      json(response, 401, { error: "unauthorized" });
      return;
    }

    if (url.pathname === "/library/sections") {
      json(response, 200, { MediaContainer: { size: sections.length, Directory: sections } });
      return;
    }

    if (url.pathname === "/status/sessions/history/all") {
      const start = Number(url.searchParams.get("X-Plex-Container-Start") ?? "0");
      const size = Number(url.searchParams.get("X-Plex-Container-Size") ?? String(PAGE_SIZE));
      const page = history.slice(start, start + size);
      json(response, 200, {
        MediaContainer: { size: page.length, totalSize: history.length, Metadata: page },
      });
      return;
    }

    const section = url.pathname.match(/^\/library\/sections\/([^/]+)\/all$/);
    if (section) {
      // Plex answers a movie section for type=1, shows for type=2 and episodes
      // for type=4. Returning the show rows to an episode request would parse
      // as "no episodes", which is exactly the failure this fixture must not
      // hide.
      const type = url.searchParams.get("type");
      const rows =
        type === "4" ? episodes[section[1]] ?? [] : library[section[1]] ?? [];
      const start = Number(url.searchParams.get("X-Plex-Container-Start") ?? "0");
      const size = Number(url.searchParams.get("X-Plex-Container-Size") ?? String(PAGE_SIZE));
      const page = rows.slice(start, start + size);
      json(response, 200, {
        MediaContainer: {
          size: page.length,
          totalSize: rows.length,
          Metadata: page,
        },
      });
      return;
    }

    json(response, 404, { error: "not found" });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  return {
    url: `http://127.0.0.1:${port}`,
    token,
    calls,
    headers,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}