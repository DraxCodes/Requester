/**
 * "Will this ask take the disk under the floor?" — one subtraction, in a place
 * a test can call.
 *
 * The app has no business deciding what a household's storage policy is; it
 * only compares two numbers arr gave it. So this module takes numbers and
 * returns a decision, and every unknown is `null` rather than a guess: a disk
 * that did not answer, a profile with no ceiling, or a warning that the admin
 * switched off all produce "no opinion", which means the ask goes through
 * exactly as it did before this lane existed.
 */

export type AskPlan = {
  /** What would be left after the download lands, as a ceiling on its size. */
  freeAfterBytes: number;
  /** True when the ask would take the disk under the floor. */
  blocks: boolean;
};

export function planAsk({
  freeBytes,
  estimateBytes,
  floorBytes,
}: {
  freeBytes: number | null;
  estimateBytes: number | null;
  floorBytes: number | null;
}): AskPlan | null {
  // Off, unknown, or nothing to take: no opinion.
  if (floorBytes === null || floorBytes <= 0) return null;
  if (freeBytes === null || estimateBytes === null) return null;
  if (!Number.isFinite(freeBytes) || !Number.isFinite(estimateBytes)) return null;
  if (estimateBytes <= 0) return null;

  const freeAfterBytes = Math.round(freeBytes - estimateBytes);
  return { freeAfterBytes, blocks: freeAfterBytes < floorBytes };
}
