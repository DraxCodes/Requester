import type { MediaType } from "@/server/metadata";
import { readSetting, writeSetting } from "@/server/settings/store";

/**
 * The household's rule for what may reach arr without a person saying yes.
 *
 * Two triggers and two switches, and they are deliberately different kinds of
 * thing. A trigger is a fact about one ask — it is over the ceiling, or it takes
 * more than a tenth of the room that is left — and it holds whatever the
 * switches say. A switch is a category the admin has decided about in advance.
 *
 * The numbers are the admin's because storage is a property of the household,
 * not of the app: the defaults are twenty gigabytes and ten per cent, which is
 * a week of ordinary grabbing for this household and not a rule about anyone
 * else's.
 *
 * A setting is a key, not a migration. Every unknown answers with the default,
 * so a hand-edited database cannot make the app invent a policy.
 */

export type ApprovalSettings = {
  /** A film above this many gigabytes always waits. 0 turns the trigger off. */
  capGb: number;
  /** A film that would take more than this share of free space always waits. 0 turns it off. */
  percentOfFree: number;
  /** The same ceiling for series. */
  tvCapGb: number;
  /** The same share for series. */
  tvPercentOfFree: number;
  /** Films under neither trigger go straight to arr when this is on. */
  autoMovie: boolean;
  /** Series asks go straight to arr when this is on. */
  autoTv: boolean;
};

export type ApprovalPolicy = {
  /** The film ceiling in bytes, or null when it is switched off. */
  capBytes: number | null;
  percentOfFree: number;
  /** The series ceiling in bytes, or null when it is switched off. */
  tvCapBytes: number | null;
  tvPercentOfFree: number;
  autoMovie: boolean;
  autoTv: boolean;
};

export const DEFAULT_APPROVAL_CAP_GB = 20;
export const DEFAULT_APPROVAL_PERCENT = 10;
export const DEFAULT_APPROVAL_AUTO_MOVIE = true;
export const DEFAULT_APPROVAL_AUTO_TV = false;

const GB = 1024 ** 3;

const KEYS = {
  capGb: "approval.capGb",
  percent: "approval.percentOfFree",
  tvCapGb: "approval.tvCapGb",
  tvPercent: "approval.tvPercent",
  movie: "approval.autoMovie",
  tv: "approval.autoTv",
} as const;

function readNumber(key: string, fallback: number, min: number, max: number): number {
  const raw = readSetting(key);
  if (raw === null) return fallback;

  const value = Number(raw);
  if (!Number.isFinite(value) || value < min) return fallback;
  return Math.min(max, value);
}

function readBoolean(key: string, fallback: boolean): boolean {
  const raw = readSetting(key);
  if (raw === null) return fallback;
  // A word this module does not recognise is not an "off": a typo must not
  // silently turn the gate on for every film in the house.
  if (raw === "on" || raw === "true" || raw === "1") return true;
  if (raw === "off" || raw === "false" || raw === "0") return false;
  return fallback;
}

export function readApprovalSettings(): ApprovalSettings {
  // A series pair that was never written inherits the film pair, so a database
  // from before this split keeps the policy it actually had rather than
  // silently reverting to 20 GB / 10%.
  const capGb = Math.round(readNumber(KEYS.capGb, DEFAULT_APPROVAL_CAP_GB, 0, 1_000_000));
  const percentOfFree = Math.round(readNumber(KEYS.percent, DEFAULT_APPROVAL_PERCENT, 0, 100));

  return {
    capGb,
    percentOfFree,
    tvCapGb: Math.round(readNumber(KEYS.tvCapGb, capGb, 0, 1_000_000)),
    tvPercentOfFree: Math.round(readNumber(KEYS.tvPercent, percentOfFree, 0, 100)),
    autoMovie: readBoolean(KEYS.movie, DEFAULT_APPROVAL_AUTO_MOVIE),
    autoTv: readBoolean(KEYS.tv, DEFAULT_APPROVAL_AUTO_TV),
  };
}

/** The settings as the decision needs them: gigabytes resolved to bytes. */
export function readApprovalPolicy(): ApprovalPolicy {
  const settings = readApprovalSettings();
  return {
    capBytes: settings.capGb > 0 ? settings.capGb * GB : null,
    percentOfFree: settings.percentOfFree,
    tvCapBytes: settings.tvCapGb > 0 ? settings.tvCapGb * GB : null,
    tvPercentOfFree: settings.tvPercentOfFree,
    autoMovie: settings.autoMovie,
    autoTv: settings.autoTv,
  };
}

/**
 * Both pairs are always written. The series pair defaults to the film pair when
 * a caller only names one, which is what the tests and the pre-split settings
 * mean by "a single policy".
 */
export function saveApprovalSettings(
  next: Omit<ApprovalSettings, "tvCapGb" | "tvPercentOfFree"> & {
    tvCapGb?: number;
    tvPercentOfFree?: number;
  },
): void {
  const tvCapGb = next.tvCapGb ?? next.capGb;
  const tvPercentOfFree = next.tvPercentOfFree ?? next.percentOfFree;

  writeSetting(KEYS.capGb, String(Math.round(next.capGb)));
  writeSetting(KEYS.percent, String(Math.round(next.percentOfFree)));
  writeSetting(KEYS.tvCapGb, String(Math.round(tvCapGb)));
  writeSetting(KEYS.tvPercent, String(Math.round(tvPercentOfFree)));
  writeSetting(KEYS.movie, next.autoMovie ? "on" : "off");
  writeSetting(KEYS.tv, next.autoTv ? "on" : "off");
}

/** Why an ask is waiting. The screen turns these into a sentence; nothing else does. */
export type ApprovalReason = "cap" | "share" | "manual";

export type ApprovalDecision = {
  /** True when the row is written `pending` instead of being sent to arr. */
  pending: boolean;
  reason: ApprovalReason | null;
};

/**
 * Would this ask wait for a person?
 *
 * Boundaries follow `planAsk`'s rule: "over the ceiling" is strictly over, so an
 * ask that lands exactly on the cap is the policy being met rather than narrowly
 * missed. A missing number never invents a decision — with no estimate and the
 * switch on, the ask goes through exactly as it did before the gate existed.
 *
 * Series are judged by the same two triggers as soon as an estimate exists — a
 * lookup that carries episode counts gives one, and a big season run should stop
 * for the same reason a big film does. When nothing could size them (no counts
 * in the draft, no comparable episodes in the library) the switch carries the
 * whole decision, and its default is that they wait.
 */
export function decideAsk({
  mediaType,
  estimateBytes,
  freeBytes,
  policy,
}: {
  mediaType: MediaType;
  estimateBytes: number | null;
  freeBytes: number | null;
  policy: ApprovalPolicy;
}): ApprovalDecision {
  const capBytes = mediaType === "movie" ? policy.capBytes : policy.tvCapBytes;
  const percentOfFree = mediaType === "movie" ? policy.percentOfFree : policy.tvPercentOfFree;

  if (estimateBytes !== null && Number.isFinite(estimateBytes) && estimateBytes > 0) {
    if (capBytes !== null && estimateBytes > capBytes) {
      return { pending: true, reason: "cap" };
    }
    if (
      percentOfFree > 0 &&
      freeBytes !== null &&
      Number.isFinite(freeBytes) &&
      freeBytes >= 0 &&
      estimateBytes > (freeBytes * percentOfFree) / 100
    ) {
      return { pending: true, reason: "share" };
    }
  }

  const auto = mediaType === "movie" ? policy.autoMovie : policy.autoTv;
  return auto ? { pending: false, reason: null } : { pending: true, reason: "manual" };
}
