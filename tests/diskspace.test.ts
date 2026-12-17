import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { integration } from "@/server/db/schema";
import { saveIntegration } from "@/server/settings";
import { arrRequest } from "@/server/arr/client";
import { diskspaceLine, formatBytes, pickDisk, readDiskspace } from "@/server/arr/diskspace";

const entries = [
  { path: "/", freeBytes: 12_000_000_000, totalBytes: 40_000_000_000, label: "/" },
  { path: "/storage", freeBytes: 41_000_000_000, totalBytes: 500_000_000_000, label: "/storage" },
  { path: "/storage/Movies", freeBytes: 5_000_000_000, totalBytes: 20_000_000_000, label: "/storage/Movies" },
];

describe("pickDisk", () => {
  it("picks the most specific path that contains the root folder", () => {
    expect(pickDisk(entries, "/storage/Movies")?.path).toBe("/storage/Movies");
    expect(pickDisk(entries, "/storage/TvShows")?.path).toBe("/storage");
  });

  it("matches root '/' when it is present and returns null when an explicit rootFolder matches no mount", () => {
    expect(pickDisk(entries, "/mnt/elsewhere")?.path).toBe("/");
    const withoutRoot = entries.filter((entry) => entry.path !== "/");
    expect(pickDisk(withoutRoot, "/mnt/elsewhere")).toBeNull();
  });

  it("normalizes Windows drive paths and backslashes", () => {
    const winEntries = [
      { path: "C:\\", freeBytes: 10_000, totalBytes: 50_000, label: "C:\\" },
      { path: "D:\\Media", freeBytes: 90_000, totalBytes: 200_000, label: "D:\\Media" },
    ];
    expect(pickDisk(winEntries, "d:/media/Movies")?.path).toBe("D:\\Media");
    expect(pickDisk(winEntries, "C:\\Users\\Videos")?.path).toBe("C:\\");
    expect(pickDisk(winEntries, "E:\\Other")).toBeNull();
  });

  it("survives a trailing slash and no root folder at all", () => {
    expect(pickDisk(entries, "/storage/TvShows/")?.path).toBe("/storage");
    expect(pickDisk(entries, null)?.path).toBe("/");
    expect(pickDisk([], "/storage")).toBeNull();
  });
});

describe("formatBytes", () => {
  it("uses the unit a storage screen uses", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1024)).toBe("1 KB");
    expect(formatBytes(41_000_000_000)).toBe("38.2 GB");
    expect(formatBytes(500_000_000_000)).toBe("466 GB");
    expect(formatBytes(2_000_000_000_000)).toBe("1.8 TB");
  });

  it("never renders a negative or a NaN", () => {
    expect(formatBytes(-1)).toBe("—");
    expect(formatBytes(Number.NaN)).toBe("—");
  });
});

describe("diskspaceLine", () => {
  it("says free of total", () => {
    expect(diskspaceLine({ freeBytes: 1024, totalBytes: 2048, path: "/" })).toBe("1 KB free of 2 KB");
  });

  it("says so when arr does not answer", () => {
    expect(diskspaceLine(null)).toBe("Disk space not reported");
  });
});

beforeEach(() => {
  const db = getDb();
  db.delete(integration).run();
  saveIntegration({ type: "sonarr", label: "Sonarr", baseUrl: "http://sonarr.test:8989", secret: "sonarr-key-1234567890abcd" });
  saveIntegration({ type: "radarr", label: "Radarr", baseUrl: "http://radarr.test:7878", secret: "radarr-key-1234567890abcd" });
});

describe("readDiskspace", () => {
  function fetchReturning(body: unknown, status = 200) {
    return (async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
  }

  it("asks the app that owns the media type", async () => {
    const seen: string[] = [];
    // arr's own field names: `freeSpace` / `totalSpace`, on the wire.
    const payload = [
      { path: "/", freeSpace: 12_000_000_000, totalSpace: 40_000_000_000 },
      { path: "/storage", freeSpace: 41_000_000_000, totalSpace: 500_000_000_000 },
      { path: "/storage/Movies", freeSpace: 5_000_000_000, totalSpace: 20_000_000_000 },
    ];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      seen.push(String(input));
      return new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;

    const disk = await readDiskspace({ mediaType: "tv", rootFolder: "/storage/TvShows" }, { fetchImpl });
    expect(disk?.path).toBe("/storage");
    expect(seen[0]).toContain("/api/v3/diskspace");
  });

  it("is null when arr refuses", async () => {
    const disk = await readDiskspace({ mediaType: "movie", rootFolder: "/storage/Movies" }, { fetchImpl: fetchReturning({}, 500) });
    expect(disk).toBeNull();
  });
});