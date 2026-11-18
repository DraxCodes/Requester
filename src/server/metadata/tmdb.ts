import type { ShelfTitle, TmdbCredential } from "./types";

/**
 * The TMDB client. One adapter, one endpoint for task 3: the trending list that
 * fills the shelf. Both credential shapes TMDB issues are supported here —
 * either a v4 JWT in an Authorization header, or a v3 key as a query parameter —
 * and the shape was decided when the key was saved, not guessed per request.
 *
 * Server-only by construction: nothing in this module is imported by a client
 * component, and the credential never becomes a prop.
 */

const API_ROOT = "https://api.themoviedb.org/3";
const TRENDING_PATH = "/trending/all/week";
const LANGUAGE = "en-GB";
const TIMEOUT_MS = 8000;
const MAX_TITLES = 24;

export class TmdbRequestError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`TMDB responded ${status}`);
    this.name = "TmdbRequestError";
    this.status = status;
  }
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asPath(value: unknown): string | null {
  return typeof value === "string" && value.startsWith("/") ? value : null;
}

function toTitle(raw: unknown): ShelfTitle | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const mediaType = item.media_type === "movie" || item.media_type === "tv" ? item.media_type : null;
  const tmdbId = asNumber(item.id);
  if (!mediaType || tmdbId === null) return null;

  const title =
    asString(item.title) ?? asString(item.name) ?? asString(item.original_title) ?? asString(item.original_name);
  if (!title) return null;

  const date = asString(item.release_date) ?? asString(item.first_air_date);
  const year = date && /^\d{4}/.test(date) ? Number(date.slice(0, 4)) : null;

  return {
    tmdbId,
    mediaType,
    title,
    overview: asString(item.overview) ?? "",
    posterPath: asPath(item.poster_path),
    backdropPath: asPath(item.backdrop_path),
    year,
    voteAverage: asNumber(item.vote_average),
  };
}

export async function fetchTrending(
  credential: TmdbCredential,
  fetchImpl: typeof fetch = fetch,
): Promise<ShelfTitle[]> {
  const url = new URL(`${API_ROOT}${TRENDING_PATH}`);
  url.searchParams.set("language", LANGUAGE);

  const headers: Record<string, string> = { accept: "application/json" };
  if (credential.kind === "bearer") {
    headers.Authorization = `Bearer ${credential.value}`;
  } else {
    url.searchParams.set("api_key", credential.value);
  }

  const response = await fetchImpl(url, {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });

  if (!response.ok) throw new TmdbRequestError(response.status);

  const body = (await response.json()) as { results?: unknown };
  const results = Array.isArray(body.results) ? body.results : [];
  return results
    .map(toTitle)
    .filter((title): title is ShelfTitle => title !== null)
    .slice(0, MAX_TITLES);
}