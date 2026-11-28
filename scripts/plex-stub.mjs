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
 */

const DEFAULT_SECTIONS = [
  { key: "1", type: "movie", title: "Movies" },
  { key: "2", type: "show", title: "TV Shows" },
];

const DEFAULT_LIBRARY = {
  "1": [
    {
      ratingKey: "475557",
      type: "movie",
      title: "Joker",
      year: 2019,
      Guid: [{ id: "imdb://tt7286456" }, { id: "tmdb://475557" }],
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
    },
  ],
};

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
  library = DEFAULT_LIBRARY,
  episodes = DEFAULT_EPISODES,
  token = "verify-plex-token",
} = {}) {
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