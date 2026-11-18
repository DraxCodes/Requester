import type { RequestStatus } from "@/lib/request-copy";
import type { TitleSnapshot } from "./radarr";

/**
 * Three words, and only one of them is a download word.
 *
 * Measured on a live pair (Radarr 5.3.6, Sonarr 3.0.10) and the reason this file
 * exists at all: the title record's `status` is *availability* (`released`,
 * `ended`), `hasFile` is *ownership*, and a queue row is *progress*. Only the
 * queue means "downloading", and it appears about ten seconds after the POST —
 * so the honest word immediately after a tap is "On its way", not "Downloading".
 *
 * Mapping `status` to a chip is the confidently-wrong answer this file refuses.
 */

export const STATUS_TTL_MS = 60_000;

export function deriveStatus(snapshot: TitleSnapshot, queued: boolean): RequestStatus {
  // Ownership outranks progress: a title that has a file is ready even if an
  // upgrade is sitting in the queue behind it.
  if (snapshot.hasFile) return "ready";
  if (queued) return "downloading";
  return "requested";
}