/**
 * TMDB poster paths and the app's own image proxy.
 *
 * The browser never sees `image.tmdb.org`. It requests `/api/img/t/p/<size>/<file>`,
 * and the route rebuilds the upstream URL from those segments after checking them
 * against this allowlist. Nothing here accepts a URL, which is the point: a
 * caller can choose a file and a size, never an origin.
 */

export const POSTER_SIZES = ["w45", "w92", "w154", "w185", "w300", "w342", "w500", "w780", "w1280", "h632", "original"] as const;
// `h632` is TMDB's documented 2x profile size; the proxy checks the segment
// against this list rather than against a per-catalogue table.
export type PosterSize = (typeof POSTER_SIZES)[number];

const SIZES = new Set<string>(POSTER_SIZES);

// TMDB file names are a base-62-ish hash plus an extension. Restricting both the
// characters and the extension keeps `/` and `..` out even before URL parsing,
// and stops the proxy ever serving an SVG or an HTML document.
const FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(jpg|jpeg|png|webp|avif)$/i;

export function isTmdbFileName(file: string): boolean {
  return FILE.test(file) && !file.includes("..");
}

/**
 * Rebuilds the upstream image URL from a `/api/img/[...path]` request, or
 * returns null when the path is not a TMDB image path. The only origin this
 * function can produce is `https://image.tmdb.org`.
 */
export function tmdbImageUrl(segments: readonly string[]): string | null {
  if (segments.length !== 4) return null;
  const [root, catalog, size, file] = segments;
  if (root !== "t" || catalog !== "p") return null;
  if (!size || !SIZES.has(size)) return null;
  if (!file || !isTmdbFileName(file)) return null;
  return `https://image.tmdb.org/t/p/${size}/${file}`;
}

/** The URL a poster component puts in `src`; null means there is no poster. */
export function posterUrl(posterPath: string | null | undefined, size: PosterSize = "w342"): string | null {
  if (!posterPath || !posterPath.startsWith("/")) return null;
  const file = posterPath.slice(1);
  if (!isTmdbFileName(file)) return null;
  return `/api/img/t/p/${size}/${file}`;
}