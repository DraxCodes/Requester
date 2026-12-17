import type { MediaType } from "@/server/metadata";
import { arrRequest, asArray, asRecord, booleanField, numberField, type ArrDeps } from "./client";
import { seriesHasFiles } from "./sonarr";

/**
 * One app's whole library, reduced to the two facts a list needs.
 *
 * The list page is the one place that shows titles nobody is looking at, so it
 * is the one place a per-title read is unaffordable: twenty rows would be forty
 * sockets. Both apps answer their whole library in one call, and a queue in
 * another, so the cost is flat no matter how many rows the household has.
 *
 * `hasFile` means "a file this app would serve": Radarr says so directly, and
 * Sonarr says so only when every episode it knows of has one — the same rule
 * `readSeries` applies to a single series.
 */

export type ArrSnapshot = {
  /** arr ids confirmed present in the app's library. */
  inLibrary: Set<number>;
  /** arr id → has a file (whole title). */
  files: Map<number, boolean>;
  /** arr id → raw Sonarr series record, for season-scoped readiness checks. */
  seriesRecords: Map<number, Record<string, unknown>>;
  /** arr ids with something in the queue right now. */
  queued: Set<number>;
  /** False when the queue read failed, so callers don't regress `downloading` → `requested`. */
  queueOk: boolean;
};

const idFieldFor = (mediaType: MediaType) => (mediaType === "tv" ? "seriesId" : "movieId");

export async function readArrSnapshot(mediaType: MediaType, deps: ArrDeps = {}): Promise<ArrSnapshot | null> {
  const type = mediaType === "tv" ? "sonarr" : "radarr";
  const libraryPath = mediaType === "tv" ? "/series" : "/movie";

  const [library, queue] = await Promise.all([
    arrRequest<unknown>(type, libraryPath, {}, deps),
    arrRequest<unknown>(type, `/queue?page=1&pageSize=250`, {}, deps),
  ]);

  if (!library.ok) return null;
  const entries = asArray(library.body);
  if (!entries) return null;

  const inLibrary = new Set<number>();
  const files = new Map<number, boolean>();
  const seriesRecords = new Map<number, Record<string, unknown>>();
  for (const entry of entries) {
    const record = asRecord(entry);
    if (!record) continue;
    const id = numberField(record, "id");
    if (id === null) continue;

    inLibrary.add(id);
    if (mediaType === "tv") {
      files.set(id, seriesHasFiles(record));
      seriesRecords.set(id, record);
    } else {
      files.set(id, booleanField(record, "hasFile"));
    }
  }

  const idField = idFieldFor(mediaType);
  const queued = new Set<number>();
  const queueRecord = queue.ok ? asRecord(queue.body) : null;
  const queueOk = queue.ok && queueRecord !== null;
  for (const entry of asArray(queueRecord?.records) ?? []) {
    const record = asRecord(entry);
    const id = record ? numberField(record, idField) : null;
    if (id !== null) queued.add(id);
  }

  return { inLibrary, files, seriesRecords, queued, queueOk };
}