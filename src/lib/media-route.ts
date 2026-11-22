import type { MediaType } from "@/server/metadata";

/**
 * The three URL segments a browse route trusts, parsed once.
 *
 * `MEDIA_TYPES` is a record keyed by the type rather than a list of strings: a
 * `readonly string[]` compiles fine if `MediaType` ever gains a member, and the
 * new value would 404 on a route the type system says exists. Keyed by the
 * type, adding a member is a build error here instead — which is the one place
 * that has to decide whether a URL segment is a media type at all.
 *
 * `hasOwn`, not `in`: `"toString" in MEDIA_TYPES` is true, and casting it would
 * send the prototype's name to TMDB as a media type.
 */
const MEDIA_TYPES: Record<MediaType, true> = { movie: true, tv: true };

export function toMediaType(value: string): MediaType | null {
  return Object.hasOwn(MEDIA_TYPES, value) ? (value as MediaType) : null;
}

/** Ids are TMDB's integers; anything else is a URL someone typed, not a title. */
export function toTmdbId(value: string): number | null {
  if (!/^\d{1,8}$/.test(value)) return null;
  const id = Number(value);
  return id > 0 ? id : null;
}

/**
 * A season number is a small non-negative integer.
 *
 * This is the first half of the quota guard: the shape is refused before the
 * metadata seam is touched. The second half — the number must appear in the
 * cached title's season list — belongs to the page, because only it has the
 * title. A value that reaches here is still not trusted as a path segment or a
 * cache key until both halves agree.
 */
export function toSeasonNumber(value: string): number | null {
  if (!/^\d{1,3}$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : null;
}

/**
 * An episode number is a positive integer, parsed the same way as a season.
 *
 * The episode page still checks it against the cached season payload before
 * rendering: the shape says "this could be a number", the payload says "this
 * season has it".
 */
export function toEpisodeNumber(value: string): number | null {
  if (!/^\d{1,4}$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}