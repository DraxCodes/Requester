/**
 * Small, pure formatters shared by the title and season pages.
 *
 * They live in `lib` so both server pages import one implementation rather
 * than growing a second copy: a runtime rendered "2h 24m" on one page and
 * "144m" on another is the kind of drift a person notices before a reviewer.
 */

/**
 * "1 request", "4 requests" — the count phrase every surface shares.
 *
 * Pluralising in one place is the same rule as the formatters below: the admin
 * panel writes counts in captions, summaries and chart tooltips, and "1 films"
 * on one of them is the drift a reviewer sees before a person does.
 */
export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** Minutes as the facts line has always written them: "148m", "2h 24m". */
export function formatRuntime(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}m`;
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
}

/**
 * A TMDB `air_date` (`YYYY-MM-DD`) as a date a person reads.
 *
 * Parsed as UTC midnight and formatted in UTC on purpose: a date without a
 * time is not an instant, and letting the server's zone move it would make the
 * capture non-deterministic and the same episode air on two days.
 */
const airDateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export function formatAirDate(iso: string): string {
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? iso : airDateFormat.format(date);
}

/** `Mon 8 Dec` for an instant, in UTC so a server zone cannot move the day. */
const dayFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

export function formatDay(at: number): string {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? "" : dayFormat.format(date);
}

/** Today as `YYYY-MM-DD` in UTC, so "unaired" is the same answer everywhere. */
export function todayIso(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * "8 episodes · 2019", or just the count when no year is known.
 *
 * One builder for the season list and the season page: a count that reads
 * "8 episodes" on one surface and "8 episode" on the other is drift a person
 * sees before a reviewer does.
 */
export function formatEpisodeCount(count: number, year: number | null): string {
  const episodes = `${count} ${count === 1 ? "episode" : "episodes"}`;
  return year ? `${episodes} · ${year}` : episodes;
}

/**
 * An excerpt that ends on a word.
 *
 * `line-clamp` cuts at the line box, so a synopsis clipped by CSS ends mid-word
 * — the "looks unfinished" signature on a narrow row. Trimming at a space before
 * the clamp is the fix; the full text belongs one click in, on the episode page.
 */
const SLICE_STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "of",
  "in",
  "on",
  "at",
  "for",
  "to",
  "and",
  "or",
  "but",
  "with",
  "from",
  "by",
  "as",
  "is",
  "was",
  "are",
  "were",
  "his",
  "her",
  "their",
  "its",
  "this",
  "that",
]);

export function synopsisExcerpt(text: string | null | undefined, max = 90): string | null {
  if (!text) return null;
  const clean = text.trim().replace(/\s+/g, " ");
  if (!clean) return null;
  if (clean.length <= max) return clean;

  const slice = clean.slice(0, max);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace > 20 ? slice.slice(0, lastSpace) : slice;

  // A cut at a space can still land on "for a" or "the". Drop the little words
  // so the excerpt ends on something worth reading, never below a few words.
  const words = cut.trimEnd().split(" ");
  while (
    words.length > 4 &&
    SLICE_STOPWORDS.has((words[words.length - 1] ?? "").toLowerCase().replace(/[^a-z]/g, ""))
  ) {
    words.pop();
  }

  const trimmed = words.join(" ").replace(/[\s,.;:—–-]+$/, "");
  return `${trimmed}…`;
}

/**
 * TMDB's name for a season number, when the payload has none.
 *
 * Season 0 is TMDB's specials bucket and is never "Season 0". The parser, the
 * season list and the page title all fall back through here so the three can
 * not disagree about what an unnamed season is called.
 */
export function formatSeasonName(number: number): string {
  return number === 0 ? "Specials" : `Season ${number}`;
}