import { createServer } from "node:http";

/**
 * A local stand-in for Radarr and Sonarr, for the capture run.
 *
 * The chip is the first surface that opens a socket while a screenshot is being
 * taken, and the verify database's Radarr row used to point at an unreachable
 * LAN address — which would have turned every title shot into a five-second
 * timeout. This server answers the same endpoints `src/server/arr/**` calls, with
 * the shapes the live probe recorded, so the four words can be photographed
 * deterministically and the run can assert which calls were made.
 *
 * One instance per app, because the two do not share a URL in reality and a
 * single stub answering `/movie` for Sonarr would hide a real routing mistake.
 * It is deliberately small: fixed paths, the API key recorded rather than
 * checked, and a mutable behaviour object instead of fixtures on disk.
 */

const RADARR_PROFILES = [
  { id: 7, name: "HD-1080p" },
  { id: 4, name: "Ultra-HD" },
];
const RADARR_FOLDERS = [
  { path: "/storage/Movies", freeSpace: 500 * 1024 ** 3, totalSpace: 1024 * 1024 ** 3 },
  { path: "/storage/Movies4K", freeSpace: 120 * 1024 ** 3, totalSpace: 500 * 1024 ** 3 },
];
const SONARR_PROFILES = [{ id: 4, name: "HD-1080p" }];
const SONARR_FOLDERS = [{ path: "/storage/TvShows", freeSpace: 800 * 1024 ** 3, totalSpace: 2048 * 1024 ** 3 }];

const DAY_MS = 86_400_000;

/** One Piece, tracked and still airing: the vault's "on air" half. */
const SONARR_LIBRARY = {
  37854: {
    arrId: 37854,
    tvdbId: 81797,
    inLibrary: true,
    title: "One Piece",
    status: "continuing",
    year: 1999,
    network: "Fuji TV",
    nextAiring: null,
  },
};

function defaultCalendar() {
  return [
    {
      seasonNumber: 1,
      episodeNumber: 4,
      title: "The Pirate King",
      airDateUtc: new Date(Date.now() + 5 * DAY_MS).toISOString(),
      series: { tvdbId: 81797, tmdbId: 37854, title: "One Piece" },
    },
  ];
}

function json(response, status, body) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The library entry shape `src/server/arr` reads: an id, a tmdb id and a title. */
function movieEntry(tmdbId, id, title) {
  return {
    id,
    tmdbId,
    title,
    year: 2021,
    titleSlug: `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${tmdbId}`,
    images: [],
    genres: [],
  };
}

function seriesEntry(tvdbId, id, title) {
  return {
    id,
    tvdbId,
    title,
    year: 2022,
    seasons: [
      { seasonNumber: 0, monitored: false },
      { seasonNumber: 1, monitored: true },
    ],
  };
}

/** The full `/series` row the vault reads, not the lookup row. */
function librarySeries(tmdbId, entry) {
  return {
    id: entry.arrId,
    tvdbId: entry.tvdbId,
    tmdbId,
    title: entry.title ?? "A Series",
    status: entry.status ?? "ended",
    year: entry.year ?? 2022,
    network: entry.network ?? "HBO",
    nextAiring: entry.nextAiring ?? null,
    seasons: [
      { seasonNumber: 0, monitored: false },
      { seasonNumber: 1, monitored: true },
    ],
    statistics: {
      episodeFileCount: entry.episodeFiles ?? 0,
      totalEpisodeCount: entry.totalEpisodes ?? 0,
    },
  };
}

/**
 * Start one stub on an ephemeral port.
 *
 * `behaviour.movies` is keyed by TMDB id and `behaviour.series` by TMDB id too
 * (the lookup term), each `{ arrId, inLibrary, hasFile, queued, title }`. For
 * series, `totalEpisodes` and `episodeFiles` decide readiness, exactly as the
 * real `statistics` block does. `duplicate` makes the next POST answer the
 * measured `*ExistsValidator` 400 instead of adding.
 */
export async function startArrStub({
  kind = "radarr",
  postDelayMs = 0,
  profiles = kind === "radarr" ? RADARR_PROFILES : SONARR_PROFILES,
  folders = kind === "radarr" ? RADARR_FOLDERS : SONARR_FOLDERS,
} = {}) {
  const calls = [];
  
  let behaviour = {
    movies: {},
    series: kind === "sonarr" ? SONARR_LIBRARY : {},
    calendar: kind === "sonarr" ? defaultCalendar() : [],
    duplicate: false,
    postDelayMs,
  };

  function configure(next) {
    behaviour = {
      ...behaviour,
      ...next,
      movies: { ...behaviour.movies, ...(next.movies ?? {}) },
      series: { ...behaviour.series, ...(next.series ?? {}) },
    };
  }

  async function readBody(request) {
    let body = "";
    for await (const chunk of request) body += chunk;
    try {
      return JSON.parse(body || "{}");
    } catch {
      return {};
    }
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const path = url.pathname;
    if (!path.startsWith("/api/v3")) {
      json(response, 404, { message: "not found" });
      return;
    }

    // Path and query only: the key is never needed in a log or an assertion
    // message, and the capture checks that it travelled as a header.
    calls.push(`${request.method} ${path}${url.search}`);

    // The settings "Test connection" reads this endpoint. It answers before the
    // kind branches because both apps expose the same shape.
    if (request.method === "GET" && path === "/api/v3/system/status") {
      json(response, 200, { appName: kind === "radarr" ? "Radarr" : "Sonarr", version: "5.2.6" });
      return;
    }

    if (request.method === "GET" && path === "/api/v3/qualityprofile") {
      json(response, 200, profiles);
      return;
    }
        if (request.method === "GET" && path === "/api/v3/rootfolder") {
      json(response, 200, folders);
      return;
    }
    // The capacity probe and the queue's decision line read this: the folders
    // arr reports, with the shape `/diskspace` really uses.
    if (request.method === "GET" && path === "/api/v3/diskspace") {
      json(
        response,
        200,
        folders.map((folder) => ({
          path: folder.path,
          freeSpace: folder.freeSpace,
          totalSpace: folder.totalSpace ?? folder.freeSpace * 2,
        })),
      );
      return;
    }
    // Sonarr v4 dropped language profiles; a 404 is "this instance has none".
    if (request.method === "GET" && path === "/api/v3/languageprofile") {
      json(response, 404, { message: "Not Found" });
      return;
    }

    if (kind === "radarr") {
      if (request.method === "GET" && path === "/api/v3/movie/lookup") {
        const tmdbId = Number((url.searchParams.get("term") ?? "").replace(/^tmdb:/, ""));
        const entry = behaviour.movies[tmdbId];
        if (!Number.isInteger(tmdbId) || !entry) {
          json(response, 200, []);
          return;
        }
        json(response, 200, [movieEntry(tmdbId, entry.inLibrary ? entry.arrId : 0, entry.title ?? "A Film")]);
        return;
      }

      if (request.method === "GET" && path === "/api/v3/movie") {
        const tmdbId = Number(url.searchParams.get("tmdbId"));
        const entry = behaviour.movies[tmdbId];
        json(response, 200, entry?.inLibrary ? [movieEntry(tmdbId, entry.arrId, entry.title ?? "A Film")] : []);
        return;
      }

      if (request.method === "POST" && path === "/api/v3/movie") {
        if (behaviour.postDelayMs > 0) await sleep(behaviour.postDelayMs);
        if (behaviour.duplicate) {
          json(response, 400, [
            {
              propertyName: "TmdbId",
              errorMessage: "This movie has already been added",
              errorCode: "MovieExistsValidator",
            },
          ]);
          return;
        }
        const parsed = await readBody(request);
        const tmdbId = Number(parsed.tmdbId);
        const entry = behaviour.movies[tmdbId] ?? {};
        // A configured title may have no id yet: that is exactly the "not in the
        // library" case the lookup spells `id: 0`.
        entry.arrId = entry.arrId ?? 7000 + (tmdbId % 1000);
        entry.inLibrary = true;
        behaviour.movies[tmdbId] = entry;
        json(response, 201, { ...parsed, id: entry.arrId });
        return;
      }

      const movieRead = path.match(/^\/api\/v3\/movie\/(\d+)$/);
      if (request.method === "GET" && movieRead) {
        const id = Number(movieRead[1]);
        const entry = Object.values(behaviour.movies).find((movie) => movie.arrId === id);
        json(response, 200, { id, hasFile: entry?.hasFile === true, title: entry?.title ?? "A Film" });
        return;
      }

      if (request.method === "GET" && path === "/api/v3/queue") {
        const ids = String(url.searchParams.get("movieIds") ?? "")
          .split(",")
          .filter(Boolean)
          .map(Number);
        const matches = Object.values(behaviour.movies).filter(
          (m) => m.queued && (ids.length === 0 || ids.includes(m.arrId)),
        );
        const records = matches.map((m, index) => ({
          id: index + 1,
          movieId: m.arrId,
          title: m.title ?? "Grabbing",
        }));
        json(response, 200, {
          page: 1,
          pageSize: 10,
          totalRecords: records.length,
          records,
        });
        return;
      }
    }

    if (kind === "sonarr") {
      if (request.method === "GET" && path === "/api/v3/series/lookup") {
        const term = url.searchParams.get("term") ?? "";
        let entry = null;
        if (term.startsWith("tvdb:")) {
          const tvdbId = Number(term.replace(/^tvdb:/, ""));
          entry = Object.values(behaviour.series).find((s) => s.tvdbId === tvdbId) ?? null;
        } else {
          const tmdbId = Number(term.replace(/^tmdb:/, ""));
          entry = Number.isInteger(tmdbId) ? (behaviour.series[tmdbId] ?? null) : null;
        }
        if (!entry) {
          json(response, 200, []);
          return;
        }
        json(response, 200, [
          seriesEntry(entry.tvdbId, entry.inLibrary ? entry.arrId : 0, entry.title ?? "A Series"),
        ]);
        return;
      }

      if (request.method === "GET" && path === "/api/v3/series") {
        const tvdbParam = url.searchParams.get("tvdbId");
        if (tvdbParam === null) {
          const rows = Object.entries(behaviour.series)
            .filter(([, entry]) => entry.inLibrary)
            .map(([tmdbId, entry]) => librarySeries(Number(tmdbId), entry));
          json(response, 200, rows);
          return;
        }
        const tvdbId = Number(tvdbParam);
        const entry = Object.values(behaviour.series).find((series) => series.tvdbId === tvdbId);
        json(response, 200, entry?.inLibrary ? [seriesEntry(entry.tvdbId, entry.arrId, entry.title ?? "A Series")] : []);
        return;
      }

      if (request.method === "GET" && path === "/api/v3/calendar") {
        json(response, 200, behaviour.calendar);
        return;
      }

      if (request.method === "POST" && path === "/api/v3/series") {
        if (behaviour.postDelayMs > 0) await sleep(behaviour.postDelayMs);
        if (behaviour.duplicate) {
          json(response, 400, [
            {
              propertyName: "TvdbId",
              errorMessage: "This series has already been added",
              errorCode: "SeriesExistsValidator",
            },
          ]);
          return;
        }
        const parsed = await readBody(request);
        const entry = Object.values(behaviour.series).find((series) => series.tvdbId === parsed.tvdbId);
        if (entry) entry.inLibrary = true;
        json(response, 201, { ...parsed, id: entry?.arrId ?? 3001 });
        return;
      }

      const seriesRead = path.match(/^\/api\/v3\/series\/(\d+)$/);
      if (request.method === "GET" && seriesRead) {
        const id = Number(seriesRead[1]);
        const entry = Object.values(behaviour.series).find((series) => series.arrId === id);
        json(response, 200, {
          id,
          title: entry?.title ?? "A Series",
          statistics: entry
            ? { episodeFileCount: entry.episodeFiles ?? 0, totalEpisodeCount: entry.totalEpisodes ?? 0 }
            : null,
        });
        return;
      }

      if (request.method === "GET" && path === "/api/v3/queue") {
        const ids = String(url.searchParams.get("seriesIds") ?? "")
          .split(",")
          .filter(Boolean)
          .map(Number);
        const matches = Object.values(behaviour.series).filter(
          (s) => s.queued && (ids.length === 0 || ids.includes(s.arrId)),
        );
        const records = matches.map((s, index) => ({
          id: index + 1,
          seriesId: s.arrId,
          title: s.title ?? "Grabbing",
        }));
        json(response, 200, {
          page: 1,
          pageSize: 10,
          totalRecords: records.length,
          records,
        });
        return;
      }
    }

    json(response, 404, { message: "not found" });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    configure,
    close() {
      return new Promise((resolve) => server.close(resolve));
    },
  };
}