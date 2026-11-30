import { asArray, asRecord, numberField } from "./client";

/**
 * How far one item has got, read from the arr queue.
 *
 * `deriveStatus` answers *which* word to show; this answers *how much*. They are
 * separate on purpose: the word is a fact arr proved and is stored on the row,
 * while progress is true for about as long as the queue row exists and must
 * never be written down. A stale percentage in SQLite would be a lie the app
 * told itself.
 *
 * Both apps answer with the same shape (`size`, `sizeleft`, `timeleft`), and both
 * refuse to be trusted: a record without a positive `size` is a queue row that
 * knows nothing about bytes — a search, a grab waiting on a client — so the
 * honest answer there is "no percentage", not zero.
 */

export type DownloadProgress = {
  /** 0–100, rounded. Only reported when arr gave both byte counts. */
  percent: number;
  /** Seconds remaining, when arr gave a parseable `timeleft`. */
  etaSeconds: number | null;
};

/** `00:12:34`, or `1.02:03:04` when the wait is measured in days. */
export function parseTimeleft(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(?:(\d+)\.)?(\d{1,3}):(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const days = match[1] ? Number(match[1]) : 0;
  const hours = Number(match[2]);
  const minutes = Number(match[3]);
  const seconds = Number(match[4]);
  const total = days * 86_400 + hours * 3_600 + minutes * 60 + seconds;
  return Number.isFinite(total) ? total : null;
}

/**
 * The queue row for this title, reduced to a percentage and an estimate.
 *
 * The id field differs by app — `movieId` for Radarr, `seriesId` for Sonarr — and
 * a page of results can hold other titles, so the row is matched rather than
 * assumed to be the first one.
 */
export function progressFromQueue(
  body: unknown,
  idField: "movieId" | "seriesId",
  arrId: number,
): DownloadProgress | null {
  const records = asArray(asRecord(body)?.records);
  if (!records) return null;

  for (const entry of records) {
    const record = asRecord(entry);
    if (!record) continue;
    if (numberField(record, idField) !== arrId) continue;

    const size = numberField(record, "size");
    const left = numberField(record, "sizeleft");
    if (size === null || left === null || size <= 0) return null;

    const done = Math.min(Math.max(size - left, 0), size);
    return {
      percent: Math.round((done / size) * 100),
      etaSeconds: parseTimeleft(record.timeleft),
    };
  }

  return null;
}