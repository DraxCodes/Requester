import type { MediaType } from "@/server/metadata";
import { arrRequest, asArray, asRecord, booleanField, numberField, type ArrDeps } from "./client";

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
  /** arr id → has a file. */
  files: Map<number, boolean>;
  /** arr ids with something in the queue right now. */
  queued: Set<number>;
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

  const files = new Map<number, boolean>();
  for (const entry of asArray(library.body) ?? []) {
    const record = asRecord(entry);
    if (!record) continue;
    const id = numberField(record, "id");
    if (id === null) continue;

    if (mediaType === "tv") {
      const statistics = asRecord(record.statistics);
      const withFiles = statistics ? numberField(statistics, "episodeFileCount") ?? 0 : 0;
      const total = statistics ? numberField(statistics, "totalEpisodeCount") ?? 0 : 0;
      files.set(id, total > 0 && withFiles >= total);
    } else {
      files.set(id, booleanField(record, "hasFile"));
    }
  }

  const idField = idFieldFor(mediaType);
  const queued = new Set<number>();
  for (const entry of asArray(asRecord(queue.body)?.records) ?? []) {
    const record = asRecord(entry);
    const id = record ? numberField(record, idField) : null;
    if (id !== null) queued.add(id);
  }

  return { files, queued };
}