import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { libraryEpisode, libraryItem, mediaServer } from "@/server/db/schema";
import {
  listMediaServers,
  normalizeMediaServerUrl,
  ownedForTitles,
  ownedTitle,
  readMediaCheck,
  saveMediaServer,
  writeMediaCheck,
} from "@/server/library";
import {
  episodeCountsBySeason,
  episodesForSeason,
  hasEpisodeIndex,
  readMediaServer,
  replaceLibrarySnapshot,
} from "@/server/library/store";

/**
 * The index, with no sockets. These are the facts a page is allowed to read
 * between syncs: what is owned, by which server, and how fresh the snapshot is.
 */

function server(kind: "plex" | "jellyfin", secret = `${kind}-token`) {
  const result = saveMediaServer({
    kind,
    label: kind === "plex" ? "Plex" : "Jellyfin",
    baseUrl: `http://${kind}.test:32400`,
    secret,
  });
  if (!result.ok) throw new Error(result.error);
  const row = listMediaServers().find((entry) => entry.kind === kind);
  if (!row) throw new Error("server row missing after save");
  return row;
}

function title(
  mediaType: "movie" | "tv",
  tmdbId: number,
  extra: Partial<{ sourceItemId: string; title: string; year: number | null; episodeCount: number | null }> = {},
) {
  return {
    sourceItemId: extra.sourceItemId ?? String(tmdbId),
    mediaType,
    tmdbId,
    title: extra.title ?? `Title ${tmdbId}`,
    year: extra.year ?? 2000,
    episodeCount: extra.episodeCount ?? null,
  };
}

function episode(showTmdbId: number, seasonNumber: number, episodeNumber: number) {
  return {
    showTmdbId,
    sourceItemId: `${showTmdbId}-${seasonNumber}-${episodeNumber}`,
    seasonNumber,
    episodeNumber,
  };
}

beforeEach(() => {
  const db = getDb();
  db.delete(libraryEpisode).run();
  db.delete(libraryItem).run();
  db.delete(mediaServer).run();
});

describe("saving a media server", () => {
  it("stores the row and masks the token", () => {
    server("plex", "account-wide-token-1234");
    const row = listMediaServers()[0];

    expect(row).toMatchObject({
      kind: "plex",
      label: "Plex",
      baseUrl: "http://plex.test:32400",
      maskedSecret: "••••1234",
      readable: true,
      lastSyncedAt: null,
      lastSyncError: null,
      itemCount: 0,
    });
  });

  it("keeps the stored token when the field is blank", () => {
    server("plex", "first-token-1111");
    const result = saveMediaServer({
      kind: "plex",
      label: "Living room Plex",
      baseUrl: "http://plex.test:32400",
      secret: "",
    });

    expect(result).toEqual({ ok: true });
    const row = listMediaServers()[0];
    expect(row?.maskedSecret).toBe("••••1111");
    expect(row?.label).toBe("Living room Plex");
  });

  it("requires a token the first time", () => {
    const result = saveMediaServer({
      kind: "plex",
      label: "Plex",
      baseUrl: "http://plex.test:32400",
      secret: "",
    });
    expect(result).toMatchObject({ ok: false, field: "secret" });
  });

  it("rejects a URL that carries credentials, a query or a fragment", () => {
    expect(normalizeMediaServerUrl("http://user:pass@plex.test:32400")).toMatchObject({ ok: false });
    expect(normalizeMediaServerUrl("http://plex.test:32400/?x=1")).toMatchObject({ ok: false });
    expect(normalizeMediaServerUrl("http://plex.test:32400/#top")).toMatchObject({ ok: false });
    expect(normalizeMediaServerUrl("ftp://plex.test")).toMatchObject({ ok: false });
    expect(normalizeMediaServerUrl("http://plex.test:32400/")).toEqual({
      ok: true,
      value: "http://plex.test:32400",
    });
  });

  it("clears the old check stamp when the row changes", () => {
    server("plex");
    writeMediaCheck("plex", true, 1_000);
    expect(readMediaCheck("plex")).toEqual({ ok: true, at: 1_000 });

    saveMediaServer({
      kind: "plex",
      label: "Plex",
      baseUrl: "http://plex.test:32400",
      secret: "new-token-2222",
    });

    expect(readMediaCheck("plex")).toBeNull();
  });

  it("reports an unreadable token instead of pretending it is empty", () => {
    server("plex");
    getDb()
      .update(mediaServer)
      .set({ secretEnc: "v1.not.a.real.payload" })
      .run();

    const row = listMediaServers()[0];
    expect(row?.readable).toBe(false);
    expect(row?.maskedSecret).toBe("unreadable");
    // The client must not try to send a token it cannot open.
    expect(readMediaServer("plex")?.readable).toBe(false);
  });
});

describe("the snapshot", () => {
  it("upserts on the title key and removes a title Plex no longer has", () => {
    const plex = server("plex");
    const at = Date.UTC(2026, 10, 28, 12, 0, 0);

    replaceLibrarySnapshot(plex.id, [title("movie", 603), title("tv", 1399, { episodeCount: 73 })], at);
    expect(listMediaServers()[0]?.itemCount).toBe(2);

    const second = replaceLibrarySnapshot(plex.id, [title("movie", 603, { title: "The Matrix" })], at);
    const rows = getDb().select().from(libraryItem).all();

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ tmdbId: 603, title: "The Matrix" });
    expect(second.getTime()).toBe(at + 1_000);
  });

  it("removes a server's items when the server is deleted", () => {
    const plex = server("plex");
    replaceLibrarySnapshot(plex.id, [title("movie", 603)], Date.now());

    getDb().delete(mediaServer).run();

    expect(getDb().select().from(libraryItem).all()).toHaveLength(0);
  });
});

describe("reading ownership", () => {
  it("merges two servers into one title's sources", () => {
    const plex = server("plex");
    const jellyfin = server("jellyfin");
    const at = Date.UTC(2026, 10, 28, 12, 0, 0);
    replaceLibrarySnapshot(plex.id, [title("movie", 603)], at);
    replaceLibrarySnapshot(jellyfin.id, [title("movie", 603)], at);

    const owned = ownedTitle("movie", 603);
    expect(owned?.sources.sort()).toEqual(["jellyfin", "plex"]);
    expect(owned?.lastSeenAt.getTime()).toBe(at);
  });

  it("does not let a film tag the series with the same TMDB id", () => {
    const plex = server("plex");
    replaceLibrarySnapshot(plex.id, [title("movie", 1399)], Date.now());

    expect(ownedTitle("movie", 1399)).not.toBeNull();
    expect(ownedTitle("tv", 1399)).toBeNull();
  });

  it("answers one page of cards with one query and only the owned keys", () => {
    const plex = server("plex");
    replaceLibrarySnapshot(
      plex.id,
      [title("movie", 603), title("tv", 1399, { episodeCount: 73 })],
      Date.now(),
    );

    const owned = ownedForTitles([
      { mediaType: "movie", tmdbId: 603 },
      { mediaType: "movie", tmdbId: 999 },
      { mediaType: "tv", tmdbId: 1399 },
      { mediaType: "tv", tmdbId: 603 },
    ]);

    expect([...owned.keys()].sort()).toEqual(["movie:603", "tv:1399"]);
    expect(owned.get("tv:1399")?.episodeCount).toBe(73);
  });

  it("keeps the newest sighting when two servers saw a title at different times", () => {
    const plex = server("plex");
    const jellyfin = server("jellyfin");
    const older = Date.UTC(2026, 10, 20);
    const newer = Date.UTC(2026, 10, 28);
    replaceLibrarySnapshot(plex.id, [title("movie", 603)], older);
    replaceLibrarySnapshot(jellyfin.id, [title("movie", 603)], newer);

    expect(ownedTitle("movie", 603)?.lastSeenAt.getTime()).toBe(newer);
  });
});

describe("the episode index", () => {
  it("writes episodes beside the titles and deletes one the server no longer has", () => {
    const plex = server("plex");
    const at = Date.UTC(2026, 10, 28, 12, 0, 0);

    replaceLibrarySnapshot(
      plex.id,
      [title("tv", 1399, { episodeCount: 3 })],
      at,
      [episode(1399, 1, 1), episode(1399, 1, 2), episode(1399, 2, 1)],
    );

    expect(listMediaServers()[0]?.episodeCount).toBe(3);
    expect(episodesForSeason(1399, 1).map((row) => row.episodeNumber).sort()).toEqual([1, 2]);

    replaceLibrarySnapshot(
      plex.id,
      [title("tv", 1399, { episodeCount: 2 })],
      at + 60_000,
      [episode(1399, 1, 1), episode(1399, 2, 1)],
    );

    const remaining = getDb().select().from(libraryEpisode).all();
    expect(remaining.map((row) => row.episodeNumber).sort()).toEqual([1, 1]);
    expect(episodesForSeason(1399, 1).map((row) => row.episodeNumber)).toEqual([1]);
    expect(hasEpisodeIndex(1399)).toBe(true);
  });

  it("clears an old episode index when a later snapshot carries none", () => {
    const plex = server("plex");
    const at = Date.UTC(2026, 10, 28, 12, 0, 0);

    replaceLibrarySnapshot(plex.id, [title("tv", 1399)], at, [episode(1399, 1, 1)]);
    expect(hasEpisodeIndex(1399)).toBe(true);

    // The lane-7 shape: titles only. An index that is not reported is not
    // evidence that the episodes are still there.
    replaceLibrarySnapshot(plex.id, [title("tv", 1399)], at + 60_000);

    expect(hasEpisodeIndex(1399)).toBe(false);
    expect(listMediaServers()[0]?.episodeCount).toBe(0);
  });

  it("merges two servers into one set of owned episode numbers", () => {
    const plex = server("plex");
    const jellyfin = server("jellyfin");
    const at = Date.UTC(2026, 10, 28, 12, 0, 0);

    replaceLibrarySnapshot(plex.id, [title("tv", 1399)], at, [
      episode(1399, 1, 1),
      episode(1399, 1, 2),
    ]);
    replaceLibrarySnapshot(jellyfin.id, [title("tv", 1399)], at, [episode(1399, 1, 1)]);

    expect(episodesForSeason(1399, 1)).toHaveLength(2);
    expect(episodeCountsBySeason(1399).get(1)).toBe(2);
  });

  it("groups counts by season and answers zero rows for a show it never saw", () => {
    const plex = server("plex");
    replaceLibrarySnapshot(
      plex.id,
      [title("tv", 1399)],
      Date.UTC(2026, 10, 28, 12, 0, 0),
      [episode(1399, 0, 1), episode(1399, 1, 1), episode(1399, 1, 2), episode(1399, 2, 1)],
    );

    const counts = episodeCountsBySeason(1399);
    expect([...counts.entries()].sort(([a], [b]) => a - b)).toEqual([
      [0, 1],
      [1, 2],
      [2, 1],
    ]);
    expect(hasEpisodeIndex(999)).toBe(false);
    expect(episodesForSeason(999, 1)).toHaveLength(0);
    expect(episodeCountsBySeason(999).size).toBe(0);
  });

  it("removes episodes when the server row is deleted", () => {
    const plex = server("plex");
    replaceLibrarySnapshot(
      plex.id,
      [title("tv", 1399)],
      Date.now(),
      [episode(1399, 1, 1)],
    );

    getDb().delete(mediaServer).run();

    expect(getDb().select().from(libraryEpisode).all()).toHaveLength(0);
  });
});