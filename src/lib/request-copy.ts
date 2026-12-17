import { formatSeasonName } from "@/lib/format";
import { integrationLabel, type IntegrationType } from "@/lib/integration";
import type { LibrarySource } from "@/lib/library";

/**
 * Every word this lane says to a person, in one place.
 *
 * Two surfaces show the same request — the chip on a title page and the row on
 * `/requests` — and the council's shape seat named the cost of letting each
 * write its own sentence: the same failure would be described two ways and
 * drift. This module is the only writer, and it lives in `lib` so a client
 * component can import it without pulling `getDb` into the browser bundle.
 *
 * The voice is the spec's: plain second person, present tense, no "successfully",
 * no "oops", no status code on a surface a person reads. "API key" is the one
 * exception, because it is the arr's own name for the thing a person copies.
 */

export type RequestStatus =
  | "requested"
  | "downloading"
  | "ready"
  | "failed"
  | "cancelled"
  | "pending"
  | "declined";

/**
 * A word the chip can show. `inArr` is not an arr status: it is the view's
 * answer when a title is tracked by Radarr or Sonarr but was not asked for
 * here, and arr has neither a file nor a queue row to justify "On its way".
 */
export type RequestWord = RequestStatus | "inArr";

/** Why a request could not be honoured, or why the last refresh failed. */
export type RequestFailure =
  | "unconfigured"
  | "unset"
  | "unreachable"
  | "refused"
  | "rejected"
  | "notfound";

/** The chip's labels. `none` is the absence of a row: nothing asked yet. */
export function requestLabel(status: RequestWord | "none", type?: IntegrationType): string {
  switch (status) {
    case "none":
      return "Ask for it";
    case "requested":
      return "On its way";
    case "downloading":
      return "Downloading";
    case "ready":
      return "Ready to watch";
    case "inArr":
      return type ? `Already in ${integrationLabel(type)}` : "Already in your library";
    case "failed":
      return "Try again";
    case "cancelled":
      return "Cancelled";
    case "pending":
      return "Waiting for approval";
    case "declined":
      return "Not approved";
  }
}

/**
 * The one line under a chip that is waiting on somebody else.
 *
 * It is the difference between "your ask did nothing" and "your ask is with a
 * person", so it is a sentence rather than a timestamp: nothing is arriving, and
 * a clock would imply otherwise.
 */
export const PENDING_HINT = "An admin has to say yes.";

/** The same courtesy after a no: the ask is still there to make again. */
export const DECLINED_HINT = "Ask again if it is still wanted.";

/** In place, same width: the busy word is never a spinner somewhere else. */
export const REQUEST_BUSY_LABEL = "Asking…";

/**
 * The fallback name when TMDB sent no title.
 *
 * `/requests`, the admin preview and the attention list all print a row that may
 * be missing its cached title; one builder keeps them from disagreeing about
 * whether a nameless series is a "series" or a "show".
 */
export function untitledLabel(mediaType: "movie" | "tv"): string {
  return mediaType === "tv" ? "Untitled series" : "Untitled film";
}

/**
 * The one sentence a browse surface says when its arr is not configured.
 *
 * Five pages state it — the shelf, search results, the title page and both
 * episode levels — and a copy sweep that misses one is the drift this module
 * exists to prevent.
 */
export const INTEGRATIONS_HINT = "A key in Integrations is all it takes.";

/** The one line under an inert chip that says how fresh its word is. */
export const STALE_FRESHNESS =
  "Showing what we knew earlier — the server didn’t answer just now.";

/**
 * "~18 minutes left" for a download arr is fetching.
 *
 * Rounded on purpose: arr's estimate moves as pieces land, and a countdown to
 * the second would be a promise about a number nobody can promise.
 */
export function etaLabel(etaSeconds: number | null): string | null {
  if (etaSeconds === null || !Number.isFinite(etaSeconds) || etaSeconds < 0) return null;
  if (etaSeconds < 90) return "under a minute left";
  const minutes = Math.round(etaSeconds / 60);
  if (minutes < 60) return `~${minutes} minutes left`;
  const hours = Math.round(minutes / 60);
  return hours === 1 ? "~1 hour left" : `~${hours} hours left`;
}

/**
 * "≈ 11.7 GB", "20 GB" — binary units, because every storage screen a person
 * compares this to uses them.
 *
 * The tilde is not decoration: the number is arr's ceiling multiplied by a
 * runtime, so it is an upper bound. Only the copy that says "about" gets one.
 */
export function approxSize(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  const negative = bytes < 0;
  let value = Math.abs(bytes);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  // Gigabytes and up keep one decimal, because that is the scale a person
  // compares ("18.3 GB free against a 20 GB floor"); smaller units are already
  // precise enough as whole numbers.
  const rounded = unit >= 3 ? Math.round(value * 10) / 10 : Math.round(value);
  const sign = negative && rounded > 0 ? "-" : "";
  return `≈ ${sign}${rounded} ${units[unit]}`;
}

/** The same size without the tilde: a floor and a free-space reading are facts. */
export function exactSize(bytes: number): string {
  return approxSize(bytes).replace("≈ ", "");
}

/** Binary units, because every storage screen a person compares this to uses them. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = value >= 100 || unit === 0 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded} ${units[unit]}`;
}

/**
 * The warning an ask earns when it would take the disk under the floor.
 *
 * These are the numbers the server read from arr; the client only formats them.
 * `lessers` is the same ask in cheaper profiles, cheapest first — the second
 * half of "block and confirm" is that a person who cannot have it big can have
 * it smaller without leaving the page.
 */
export type RequestWarning = {
  estimateBytes: number;
  freeBytes: number;
  freeAfterBytes: number;
  floorBytes: number;
  /** The path arr reported for the disk this would land on. */
  path: string;
  lessers: { qualityProfileId: number; name: string; estimateBytes: number }[];
  /**
   * The same ask would also wait for an admin. One sentence, one decision point:
   * the person learns both facts before tapping, rather than confirming a
   * warning only to be told there is a second gate behind it.
   */
  needsApproval?: boolean;
};

/**
 * The one sentence that explains why the ask stopped.
 *
 * Two numbers and a policy, in the order a person needs them: what it would
 * cost, what that leaves, and the line it crosses. The disk is named because a
 * household with two drives needs to know which one is full.
 */
export function warningSentence(warning: RequestWarning): string {
  return `${approxSize(warning.estimateBytes)} would leave ${exactSize(
    warning.freeAfterBytes,
  )} free on ${warning.path}, under the ${exactSize(warning.floorBytes)} this app keeps free.`;
}

/**
 * The second sentence a warning earns when the same ask also needs a person.
 *
 * Kept out of `warningSentence` because the floor is a fact about the disk and
 * approval is a fact about the household's policy. Both are true, and a person
 * should learn both before they tap rather than discover the second gate after.
 */
export function approvalClause(warning: RequestWarning): string | null {
  return warning.needsApproval ? "It also needs an admin’s yes." : null;
}

/**
 * The queue's numbers for one waiting ask: what it costs, what is free now, on
 * which disk.
 *
 * A series has no estimate yet and says so instead of printing a dash: "Size
 * unknown" is the honest version of a number nobody can produce yet. The free
 * space is read when the admin looks, not when the ask was made — that is the
 * number the decision is actually about.
 */
export function decisionLine({
  estimateBytes,
  freeBytes,
  path,
}: {
  estimateBytes: number | null;
  freeBytes: number | null;
  path: string | null;
}): string {
  const size =
    estimateBytes !== null && Number.isFinite(estimateBytes) && estimateBytes > 0
      ? approxSize(estimateBytes)
      : "Size unknown";
  const room =
    freeBytes !== null && Number.isFinite(freeBytes) && freeBytes >= 0
      ? `${exactSize(freeBytes)} free${path ? ` on ${path}` : ""}`
      : "Free space unknown";
  return `${size} · ${room}`;
}

function numberedSeasonsLabel(numbered: readonly number[]): string {
  if (numbered.length === 1) return formatSeasonName(numbered[0]!);
  const contiguous = numbered.every((value, index) => index === 0 || value === numbered[index - 1]! + 1);
  if (contiguous && numbered.length > 2) return `Seasons ${numbered[0]}–${numbered[numbered.length - 1]}`;
  const head = numbered.slice(0, -1).join(", ");
  return `Seasons ${head} and ${numbered[numbered.length - 1]}`;
}

/**
 * "Season 3", "Specials", "Seasons 1 and 2", "Seasons 1–4".
 *
 * A run collapses to a range so the line stays one line at 375; anything else is
 * written out, because "1, 2 and 4" is what a person would say.
 */
export function seasonScopeLabel(seasons: readonly number[] | null | undefined): string | null {
  if (!seasons || seasons.length === 0) return null;
  const sorted = [...new Set(seasons)].sort((a, b) => a - b);
  if (sorted.length === 1) return formatSeasonName(sorted[0]!);

  const hasSpecials = sorted[0] === 0;
  const numbered = hasSpecials ? sorted.slice(1) : sorted;
  if (hasSpecials) {
    return `${formatSeasonName(0)} and ${numberedSeasonsLabel(numbered)}`;
  }

  return numberedSeasonsLabel(numbered);
}

/**
 * What a season page says when the series already has a request.
 *
 * Pressing Ask here cannot add a season: the row is per series and arr has
 * already answered for it. Widening the ask means changing it in Sonarr, so the
 * page says exactly that rather than showing a button that quietly does nothing.
 */
export function seasonNoticeLine(
  seasons: readonly number[] | null,
  seasonNumber: number,
  seriesTitle: string | null,
  status?: RequestWord | "none",
): string {
  const show = seriesTitle ? seriesTitle : "This series";
  const seasonName = formatSeasonName(seasonNumber);

  if (status === "inArr") {
    if (!seasons || seasons.length === 0) {
      return `${show} is already in Sonarr, so manage which seasons are monitored there.`;
    }
    if (seasons.includes(seasonNumber)) {
      return `${seasonName} is already tracked in Sonarr.`;
    }
    return `${show} is already in Sonarr. ${seasonName} is not part of that request — widening it means changing the series in Sonarr.`;
  }

  if (status === "ready") {
    if (!seasons || seasons.length === 0) {
      return `${show} is already ready to watch.`;
    }
    if (seasons.includes(seasonNumber)) {
      return `${seasonName} is already ready to watch.`;
    }
  }

  if (status === "pending") {
    if (!seasons || seasons.length === 0) {
      return `${show} was asked for as a whole series and is waiting for approval.`;
    }
    if (seasons.includes(seasonNumber)) {
      return `${seasonName} is waiting for approval.`;
    }
  }

  if (!seasons || seasons.length === 0) {
    return `${show} was asked for as a whole series, so every season is already on its way.`;
  }
  if (seasons.includes(seasonNumber)) {
    return `${seasonName} is already on its way.`;
  }
  const scope = seasonScopeLabel(seasons) ?? "another season";
  return `${show} was asked for as ${scope.toLowerCase()}. ${seasonName} is not part of that request — widening it means changing the series in Sonarr.`;
}

export function checkedLabel(checkedAt: Date | null, stale: boolean, now: number = Date.now()): string | null {
  if (!checkedAt) return null;
  if (stale) return STALE_FRESHNESS;
  const minutes = Math.floor((now - checkedAt.getTime()) / 60_000);
  if (minutes < 1) return null;
  if (minutes < 60) return `Checked ${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Checked ${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `Checked ${days} day${days === 1 ? "" : "s"} ago`;
}

/**
 * One sentence per failure, naming the app the person's admin configured.
 *
 * The two "ask your admin" cases are deliberately different lengths: the admin
 * reads an instruction, everyone else reads a request. Neither blames the person
 * who tapped.
 */
export function failureSentence(
  failure: RequestFailure | null,
  type: IntegrationType,
  { isAdmin }: { isAdmin: boolean },
): string | null {
  if (!failure) return null;
  const name = integrationLabel(type);

  switch (failure) {
    case "unconfigured":
      return isAdmin
        ? `Add ${name} in Integrations, then try again.`
        : `${name} isn’t connected. Ask your admin to add it in Integrations.`;
    case "unset":
      return isAdmin
        ? `Choose a quality profile and folder on Requests, then try again.`
        : "Requests need one setup step. Ask your admin to finish request setup.";
    case "unreachable":
      return `Couldn’t reach ${name}. Is it running and on the same network?`;
    case "refused":
      return `${name} rejected the API key. Copy it again from ${name} → Settings → General.`;
    case "notfound":
      return `${name} couldn’t find that title. Try again later, or search for it in ${name} itself.`;
    case "rejected":
      return `${name} wouldn’t accept that request. Check its own queue for details.`;
  }
}

/** Which arr answers for a media type. One line, because two would drift. */
export function integrationFor(mediaType: "movie" | "tv"): IntegrationType {
  return mediaType === "tv" ? "sonarr" : "radarr";
}

/**
 * The state as a client component receives it.
 *
 * Dates do not cross this boundary as `Date` on purpose: the route answers JSON
 * and the page passes the same shape, so one serialiser serves both and a
 * component never has to know which one gave it the value.
 */
export type RequestStateView = {
  status: RequestWord | "none";
  checkedAt: string | null;
  stale: boolean;
  failure: RequestFailure | null;
  blocked: "unconfigured" | "unset" | null;
  /** Media servers that already hold it; empty when nothing local owns it. */
  sources: LibrarySource[];
  /** How far the download has got, when arr is fetching it right now. */
  progress: { percent: number; etaSeconds: number | null } | null;
  /** Seasons asked for, or null for the whole series. */
  seasons: number[] | null;
  /**
   * The ask would take the disk under the floor. Present only on a refusal:
   * it is the server's "not yet", and the next POST either confirms it or
   * carries a cheaper profile.
   */
  warning: RequestWarning | null;
  /** Whether the signed-in caller is allowed to cancel/withdraw this request. */
  canCancel?: boolean;
};

/** Rank of a state, so a refresh can never walk a chip backwards. */
export function statusRank(status: RequestWord | "none"): number {
  switch (status) {
    case "none":
      return 0;
    case "failed":
      return 0;
    case "cancelled":
    case "declined":
      // The same rung as nothing at all: a cancelled or refused request asks to
      // be made again.
      return 0;
    case "requested":
      return 1;
    case "pending":
      // A settled answer, not progress: an admin has it, and a mount-time
      // refresh must not walk it back to "Ask for it".
      return 1;
    case "inArr":
      // The same rung as On its way: it is a settled answer, not progress.
      return 1;
    case "downloading":
      return 2;
    case "ready":
      return 3;
  }
}

/**
 * When a request was made, in the same voice as `checkedLabel`.
 *
 * The list is read fresh on every visit, so this is computed on the server and
 * never ticks: a page that ages in place would need a timer for one line.
 */
export function askedLabel(createdAt: Date, now: number = Date.now()): string {
  const minutes = Math.floor((now - createdAt.getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}
