import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { integration } from "@/server/db/schema";
import { saveIntegration } from "@/server/settings";
import {
  PRESETS,
  planPresets,
  presetBody,
  provisionQualityPresets,
  qualityEntries,
  type QualityEntry,
} from "@/server/arr/presets";

/**
 * The presets, and the one write this app makes to arr outside a request.
 *
 * What is pinned: qualities are selected by name (ids belong to the instance),
 * a name that already exists is never posted again, a preset with nothing to
 * select is skipped rather than posted empty, and one failed POST does not stop
 * the others.
 */

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const CATALOGUE: QualityEntry[] = [
  { id: 1, name: "SDTV" },
  { id: 5, name: "WEBDL-720p" },
  { id: 8, name: "WEBDL-1080p" },
  { id: 9, name: "Bluray-1080p" },
];

function stub({
  profiles = [{ id: 1, name: "Any" }],
  definitions = CATALOGUE,
  onPost = () => jsonResponse({ id: 9 }, 201),
}: {
  profiles?: unknown[];
  definitions?: QualityEntry[];
  onPost?: () => Response;
} = {}) {
  const writes: { path: string; body: Record<string, unknown> }[] = [];

  const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : String(input));
    const method = init.method ?? "GET";

    if (method === "POST") {
      writes.push({ path: url.pathname, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      return onPost();
    }

    if (url.pathname.endsWith("/qualitydefinition")) {
      return jsonResponse(
        definitions.map((quality) => ({
          quality,
          title: quality.name,
          weight: 1,
          minSize: 0,
          maxSize: 100,
          preferredSize: 95,
        })),
      );
    }
    if (url.pathname.endsWith("/qualityprofile")) return jsonResponse(profiles);
    return jsonResponse({}, 404);
  }) as unknown as typeof fetch;

  return { fetchImpl, writes };
}

beforeEach(() => {
  const db = getDb();
  db.delete(integration).run();
  saveIntegration({ type: "radarr", label: "Radarr", baseUrl: "http://radarr.test:7878", secret: "radarr-key-1234567890abcd" });
});

describe("qualityEntries", () => {
  it("reads the quality's own id and name, not the display title", () => {
    expect(qualityEntries([{ quality: { id: 8, name: "WEBDL-1080p" }, title: "1080p WEB-DL" }])).toEqual([
      { id: 8, name: "WEBDL-1080p" },
    ]);
  });

  it("drops anything without a quality block", () => {
    expect(qualityEntries([{ title: "Group" }, null, { quality: { id: 3, name: "DVD" } }])).toEqual([
      { id: 3, name: "DVD" },
    ]);
  });
});

describe("presetBody", () => {
  it("allows the qualities this instance has and cuts off at the best of them", () => {
    const preset = PRESETS.find((entry) => entry.id === "1080p-best")!;
    const body = presetBody(preset, CATALOGUE)!;

    expect(body.name).toBe("1080p · best");
    expect(body.upgradeAllowed).toBe(true);
    expect(body.cutoff).toBe(9); // Bluray-1080p is the best selected
    expect(body.items).toEqual([
      { quality: { id: 1 }, allowed: false },
      { quality: { id: 5 }, allowed: false },
      { quality: { id: 8 }, allowed: true },
      { quality: { id: 9 }, allowed: true },
    ]);
  });

  it("uses only the names the instance actually defines", () => {
    // No WEBRip anywhere: the 720p preset still selects WEBDL-720p.
    const preset = PRESETS.find((entry) => entry.id === "720p-efficient")!;
    const body = presetBody(preset, CATALOGUE)!;
    expect(body.items.filter((item) => item.allowed).map((item) => item.quality.id)).toEqual([5]);
    expect(body.cutoff).toBe(5);
  });

  it("sets WEBDL as the cutoff rather than WEBRip when both are present", () => {
    const catalogue: QualityEntry[] = [
      { id: 12, name: "WEBRip-720p" },
      { id: 5, name: "WEBDL-720p" },
      { id: 15, name: "WEBRip-1080p" },
      { id: 8, name: "WEBDL-1080p" },
    ];
    const p1080 = PRESETS.find((entry) => entry.id === "1080p-efficient")!;
    expect(presetBody(p1080, catalogue)?.cutoff).toBe(8);
    const p720 = PRESETS.find((entry) => entry.id === "720p-efficient")!;
    expect(presetBody(p720, catalogue)?.cutoff).toBe(5);
  });

  it("is null when none of the preset's qualities exist", () => {
    const preset = PRESETS.find((entry) => entry.id === "1080p-efficient")!;
    expect(presetBody(preset, [{ id: 1, name: "SDTV" }])).toBeNull();
  });
});

describe("planPresets", () => {
  it("skips a profile whose name already exists, in any case", () => {
    const plan = planPresets(["1080P · BEST"], CATALOGUE);
    expect(plan.existing).toEqual(["1080p · best"]);
    expect(plan.create.map((entry) => entry.preset.name)).toEqual(["720p · efficient", "1080p · efficient"]);
  });

  it("names the presets an instance cannot express", () => {
    const plan = planPresets([], [{ id: 1, name: "SDTV" }]);
    expect(plan.create).toEqual([]);
    expect(plan.unmatched).toHaveLength(3);
  });
});

describe("provisionQualityPresets", () => {
  it("posts only the missing presets, with complete bodies", async () => {
    const { fetchImpl, writes } = stub({ profiles: [{ id: 1, name: "Any" }, { id: 4, name: "1080p · best" }] });

    const result = await provisionQualityPresets("radarr", { fetchImpl });

    expect(result).toMatchObject({
      created: ["720p · efficient", "1080p · efficient"],
      existing: ["1080p · best"],
      unmatched: [],
      failed: [],
    });
    expect(writes).toHaveLength(2);
    expect(writes.map((write) => write.body.name)).toEqual(["720p · efficient", "1080p · efficient"]);
    expect(writes[0]!.body).toMatchObject({ upgradeAllowed: true, cutoff: 5 });
  });

  it("posts nothing when every preset already exists", async () => {
    const { fetchImpl, writes } = stub({
      profiles: PRESETS.map((preset, index) => ({ id: index + 1, name: preset.name })),
    });

    const result = await provisionQualityPresets("radarr", { fetchImpl });

    expect(writes).toEqual([]);
    expect(result).toMatchObject({ created: [], existing: PRESETS.map((preset) => preset.name) });
  });

  it("keeps going after one failed post, and says which failed", async () => {
    let calls = 0;
    const { fetchImpl, writes } = stub({
      onPost: () => (++calls === 1 ? jsonResponse({ message: "nope" }, 400) : jsonResponse({ id: 9 }, 201)),
    });

    const result = await provisionQualityPresets("radarr", { fetchImpl });

    expect(writes).toHaveLength(3);
    expect(result).toMatchObject({ created: ["1080p · efficient", "1080p · best"] });
    expect(result).toMatchObject({ failed: [{ name: "720p · efficient", failure: "rejected" }] });
  });

  it("refuses to guess when the app is not configured", async () => {
    getDb().delete(integration).run();
    const { fetchImpl } = stub();

    expect(await provisionQualityPresets("radarr", { fetchImpl })).toEqual({ ok: false, failure: "unconfigured" });
  });

  it("includes Radarr v5 language copied from existing profiles or schema", async () => {
    const { fetchImpl, writes } = stub({
      profiles: [{ id: 1, name: "Any", language: { id: -2, name: "Original" } }],
    });

    const result = await provisionQualityPresets("radarr", { fetchImpl });
    expect(result).toMatchObject({ failed: [] });
    expect(writes).toHaveLength(3);
    for (const write of writes) {
      expect(write.body.language).toEqual({ id: -2, name: "Original" });
    }
  });

  it("reports a failed read instead of an empty success", async () => {
    const fetchImpl = (async () => jsonResponse({}, 401)) as unknown as typeof fetch;
    expect(await provisionQualityPresets("radarr", { fetchImpl })).toEqual({ ok: false, failure: "refused" });
  });
});