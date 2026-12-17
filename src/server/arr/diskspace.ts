import type { MediaType } from "@/server/metadata";
import { formatBytes } from "@/lib/request-copy";
import { arrRequest, asArray, asRecord, numberField, type ArrDeps } from "./client";

/**
 * How much room the disk holding this app's media actually has.
 *
 * The arrs answer this for their own volumes, and only their own: `/diskspace`
 * reports the filesystems arr can see, keyed by path. That is the honest source
 * — the app never probes a host it may not be running on, and the number is
 * about the disk the file will land on rather than the disk the container sees.
 *
 * A root folder is matched against the reported paths longest-first, because a
 * library at `/storage/Movies` may sit inside a mount reported as `/storage`,
 * and the more specific entry is the one that answers for it.
 */

export type Diskspace = {
  freeBytes: number;
  totalBytes: number;
  /** The path arr reported, so the screen can say which disk it means. */
  path: string;
};

type DiskEntry = Diskspace & { label: string };

function parseDiskspace(body: unknown): DiskEntry[] {
  return (asArray(body) ?? []).flatMap((entry) => {
    const record = asRecord(entry);
    if (!record) return [];
    const path = typeof record.path === "string" ? record.path : null;
    const freeBytes = numberField(record, "freeSpace");
    const totalBytes = numberField(record, "totalSpace");
    if (!path || freeBytes === null || totalBytes === null) return [];
    return [{ path, freeBytes, totalBytes, label: path }];
  });
}

function normalizeMountPath(raw: string): string {
  const slashed = raw.replace(/\\/g, "/");
  const trimmed = slashed === "/" ? "/" : slashed.replace(/\/+$/, "");
  return /^[A-Za-z]:(?:\/|$)/.test(trimmed) ? trimmed.toLowerCase() : trimmed;
}

/** The entry that answers for `rootFolder`, or `null` when an explicit folder matches no mount. */
export function pickDisk(entries: readonly DiskEntry[], rootFolder: string | null): DiskEntry | null {
  if (entries.length === 0) return null;
  if (!rootFolder) return entries[0] ?? null;

  const normalised = normalizeMountPath(rootFolder);
  const matching = entries
    .map((entry) => ({ entry, path: normalizeMountPath(entry.path) }))
    .filter(({ path }) => {
      if (path === "/") return normalised.startsWith("/");
      return path === normalised || normalised.startsWith(`${path}/`);
    })
    .sort((a, b) => b.path.length - a.path.length);

  return matching[0]?.entry ?? null;
}

export async function readDiskspace(
  { mediaType, rootFolder }: { mediaType: MediaType; rootFolder: string | null },
  deps: ArrDeps = {},
): Promise<Diskspace | null> {
  const type = mediaType === "tv" ? "sonarr" : "radarr";
  const reply = await arrRequest<unknown>(type, "/diskspace", {}, deps);
  if (!reply.ok) return null;

  const disk = pickDisk(parseDiskspace(reply.body), rootFolder);
  return disk ? { freeBytes: disk.freeBytes, totalBytes: disk.totalBytes, path: disk.path } : null;
}

/** "41.2 GB free of 500 GB" — the one line the admin screen shows. */
export function diskspaceLine(diskspace: Diskspace | null): string {
  if (!diskspace) return "Disk space not reported";
  return `${formatBytes(diskspace.freeBytes)} free of ${formatBytes(diskspace.totalBytes)}`;
}

/** Binary units, re-exported from request-copy so client and server share one formatter. */
export { formatBytes };