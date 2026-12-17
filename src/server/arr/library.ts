import { randomUUID } from "node:crypto";
import { and, asc, count, eq, gte } from "drizzle-orm";
import { getDb } from "@/server/db";
import { arrEpisode, arrSeries, integration } from "@/server/db/schema";
import { listIntegrations } from "@/server/settings";
import {
  arrRequest,
  asArray,
  asRecord,
  numberField,
  type ArrDeps,
  type ArrFailure,
} from "./client";

/**
 * The Sonarr half of the media vault.
 *
 * `/series` answers "what is tracked and is it still airing"; `/calendar`
 * answers "what airs next". Both are read once per snapshot and stored, so the
 * vault page never waits on Sonarr. The snapshot is all-or-nothing: a failed
 * calendar keeps the previous series rows too, because a half-page that says
 * "nothing airs" is worse than a stale one.
 *
 * This module is not the request path. `sonarr.ts` remains the client for
 * lookup/add/readiness; this one only owns the airing inventory.
 */

const CALENDAR_DAYS = 14;
const DAY_MS = 86_400_000;

export type SonarrSeries = {
  tvdbId: number;
  tmdbId: number | null;
  title: string;
  status: string | null;
  year: number | null;
  network: string | null;
  nextAiring: Date | null;
};

export type SonarrEpisode = {
  seriesTvdbId: number;
  seriesTmdbId: number | null;
  seriesTitle: string;
  seasonNumber: number;
  episodeNumber: number;
  title: string | null;
  airDate: Date;
};

export type SonarrSnapshot = {
  configured: boolean;
  readable: boolean;
  integrationId: string | null;
  syncedAt: Date | null;
  error: string | null;
  /** Every stored series in the snapshot. */
  series: number;
  /** `status === "continuing"`. */
  continuing: number;
  nextEpisodes: SonarrEpisode[];
};

function dateValue(value: unknown): Date | null {
  if (typeof value !== "string" || !value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function textValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function statusValue(value: unknown): string | null {
  return value === "continuing" || value === "ended" || value === "upcoming" || value === "deleted"
    ? value
    : null;
}

/** One `GET /api/v3/series` body, reduced to the vault's fields. */
export function parseSonarrSeries(body: unknown): SonarrSeries[] {
  return (asArray(body) ?? []).flatMap((row) => {
    const record = asRecord(row);
    if (!record) return [];
    const tvdbId = numberField(record, "tvdbId");
    const title = textValue(record.title);
    if (tvdbId === null || tvdbId <= 0 || !title) return [];
    const tmdbId = numberField(record, "tmdbId");

    return [
      {
        tvdbId,
        tmdbId: tmdbId !== null && tmdbId > 0 ? tmdbId : null,
        title,
        status: statusValue(record.status),
        year: numberField(record, "year"),
        network: textValue(record.network),
        nextAiring: dateValue(record.nextAiring),
      },
    ];
  });
}

/** One `GET /api/v3/calendar` body, reduced to the vault's fields. */
export function parseSonarrCalendar(body: unknown): SonarrEpisode[] {
  return (asArray(body) ?? []).flatMap((row) => {
    const record = asRecord(row);
    if (!record) return [];
    const series = asRecord(record.series);
    const seriesTvdbId = series ? numberField(series, "tvdbId") : null;
    const seriesTitle = series ? textValue(series.title) : null;
    const seasonNumber = numberField(record, "seasonNumber");
    const episodeNumber = numberField(record, "episodeNumber");
    const airDate = dateValue(record.airDateUtc) ?? dateValue(record.airDate);

    if (
      seriesTvdbId === null ||
      seriesTvdbId <= 0 ||
      !seriesTitle ||
      seasonNumber === null ||
      episodeNumber === null ||
      !airDate
    ) {
      return [];
    }

    const seriesTmdbId = series ? numberField(series, "tmdbId") : null;
    return [
      {
        seriesTvdbId,
        seriesTmdbId: seriesTmdbId !== null && seriesTmdbId > 0 ? seriesTmdbId : null,
        seriesTitle,
        seasonNumber,
        episodeNumber,
        title: textValue(record.title),
        airDate,
      },
    ];
  });
}

function utcDate(at: number): string {
  const date = new Date(at);
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${date.getUTCFullYear()}-${month}-${day}`;
}

function startOfUtcDay(at: number): number {
  const date = new Date(at);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

export async function fetchSonarrLibrary(
  deps: ArrDeps = {},
): Promise<
  { ok: true; series: SonarrSeries[]; episodes: SonarrEpisode[] } | { ok: false; failure: ArrFailure }
> {
  const now = deps.now?.() ?? Date.now();
  const from = startOfUtcDay(now);
  const to = now + CALENDAR_DAYS * DAY_MS;

  const seriesReply = await arrRequest<unknown>("sonarr", "/series", {}, deps);
  if (!seriesReply.ok) return { ok: false, failure: seriesReply.failure };
  if (!Array.isArray(seriesReply.body)) return { ok: false, failure: "rejected" };

  const calendarReply = await arrRequest<unknown>(
    "sonarr",
    `/calendar?start=${utcDate(from)}&end=${utcDate(to)}&includeSeries=true`,
    {},
    deps,
  );
  if (!calendarReply.ok) return { ok: false, failure: calendarReply.failure };
  if (!Array.isArray(calendarReply.body)) return { ok: false, failure: "rejected" };

  const episodes = parseSonarrCalendar(calendarReply.body).filter(
    (episode) => episode.airDate.getTime() >= from && episode.airDate.getTime() <= to,
  );

  return { ok: true, series: parseSonarrSeries(seriesReply.body), episodes };
}

export type SonarrSyncOutcome =
  | { ok: true; series: number; episodes: number; seenAt: Date }
  | { ok: false; failure: ArrFailure };

/**
 * Replace the Sonarr snapshot in one transaction.
 *
 * A failure writes only `library_error` on the integration row; the previous
 * series and episodes stay, exactly like a failed Plex sync. Two rows for the
 * same calendar episode are collapsed before insert, so a server that repeats a
 * row cannot abort the snapshot.
 */
export async function syncSonarrLibrary(deps: ArrDeps = {}): Promise<SonarrSyncOutcome> {
  const summary = listIntegrations().find((row) => row.type === "sonarr") ?? null;
  if (!summary || !summary.readable) return { ok: false, failure: "unconfigured" };

  const result = await fetchSonarrLibrary(deps);
  if (!result.ok) {
    getDb()
      .update(integration)
      .set({ libraryError: result.failure, updatedAt: new Date() })
      .where(eq(integration.id, summary.id))
      .run();
    return { ok: false, failure: result.failure };
  }

  const now = deps.now?.() ?? Date.now();
  const previous = getDb()
    .select({ at: integration.librarySyncedAt })
    .from(integration)
    .where(eq(integration.id, summary.id))
    .get();
  const seenAt = new Date(Math.max(now, (previous?.at?.getTime() ?? 0) + 1_000));

  const seriesByKey = new Map(result.series.map((row) => [row.tvdbId, row]));
  const episodesByKey = new Map(
    result.episodes.map((row) => [
      `${row.seriesTvdbId}:${row.seasonNumber}:${row.episodeNumber}`,
      row,
    ]),
  );

  getDb().transaction((tx) => {
    tx.delete(arrSeries).where(eq(arrSeries.integrationId, summary.id)).run();
    tx.delete(arrEpisode).where(eq(arrEpisode.integrationId, summary.id)).run();

    for (const row of seriesByKey.values()) {
      tx.insert(arrSeries)
        .values({
          id: randomUUID(),
          integrationId: summary.id,
          tvdbId: row.tvdbId,
          tmdbId: row.tmdbId,
          title: row.title,
          status: row.status,
          year: row.year,
          network: row.network,
          nextAiring: row.nextAiring,
          seenAt,
        })
        .run();
    }

    for (const row of episodesByKey.values()) {
      tx.insert(arrEpisode)
        .values({
          id: randomUUID(),
          integrationId: summary.id,
          seriesTvdbId: row.seriesTvdbId,
          seriesTmdbId: row.seriesTmdbId,
          seriesTitle: row.seriesTitle,
          seasonNumber: row.seasonNumber,
          episodeNumber: row.episodeNumber,
          title: row.title,
          airDate: row.airDate,
          seenAt,
        })
        .run();
    }

    tx.update(integration)
      .set({ librarySyncedAt: seenAt, libraryError: null, updatedAt: new Date() })
      .where(eq(integration.id, summary.id))
      .run();
  });

  return {
    ok: true,
    series: seriesByKey.size,
    episodes: episodesByKey.size,
    seenAt,
  };
}

/**
 * The vault's read of the Sonarr snapshot. No socket.
 *
 * `readable` is false when `ENCRYPTION_KEY` changed; the page must not call
 * that "unconfigured", because the row is there and the fix is different.
 */
export function readSonarrSnapshot(now: number = Date.now(), limit = 6): SonarrSnapshot {
  const summary = listIntegrations().find((row) => row.type === "sonarr") ?? null;
  if (!summary) {
    return {
      configured: false,
      readable: false,
      integrationId: null,
      syncedAt: null,
      error: null,
      series: 0,
      continuing: 0,
      nextEpisodes: [],
    };
  }

  const db = getDb();
  const total =
    db
      .select({ n: count() })
      .from(arrSeries)
      .where(eq(arrSeries.integrationId, summary.id))
      .all()[0]?.n ?? 0;
  const continuing =
    db
      .select({ n: count() })
      .from(arrSeries)
      .where(and(eq(arrSeries.integrationId, summary.id), eq(arrSeries.status, "continuing")))
      .all()[0]?.n ?? 0;

  const nextEpisodes = db
    .select({
      seriesTvdbId: arrEpisode.seriesTvdbId,
      seriesTmdbId: arrEpisode.seriesTmdbId,
      seriesTitle: arrEpisode.seriesTitle,
      seasonNumber: arrEpisode.seasonNumber,
      episodeNumber: arrEpisode.episodeNumber,
      title: arrEpisode.title,
      airDate: arrEpisode.airDate,
    })
    .from(arrEpisode)
    .where(
      and(eq(arrEpisode.integrationId, summary.id), gte(arrEpisode.airDate, new Date(startOfUtcDay(now)))),
    )
    .orderBy(asc(arrEpisode.airDate))
    .limit(limit)
    .all();

  return {
    configured: true,
    readable: summary.readable,
    integrationId: summary.id,
    syncedAt: summary.librarySyncedAt,
    error: summary.libraryError,
    series: total,
    continuing,
    nextEpisodes,
  };
}