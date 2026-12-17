import type { IntegrationType } from "@/server/settings";
import { arrRequest, asArray, asRecord, numberField, type ArrDeps, type ArrFailure } from "./client";

/**
 * The quality profiles this app can create, when the operator has not.
 *
 * The app cannot assume somebody built profiles by hand: a fresh Radarr has one
 * profile called "Any", and the "ask in 720p" offer has nowhere to point. These
 * presets are the shortest honest list — a 720p set, a 1080p set, and a 1080p
 * set that allows a full Bluray — expressed as *quality names*, never ids,
 * because ids are stable while the set of qualities is not: an instance without
 * 2160p definitions still has the same 1080p ones, and a preset that hard-coded
 * ids would silently select the wrong thing.
 *
 * They are created only when an admin asks, and a profile with the same name is
 * never touched: the name is the identity, and overwriting somebody's tuned
 * profile because it shares a word would be the worst kind of helpful.
 */

/** One quality this instance knows about, from `/qualitydefinition`. */
export type QualityEntry = { id: number; name: string };

/**
 * `/qualitydefinition` → (id, name) pairs.
 *
 * The name lives under `quality.name`; the entry's own `title` is a display
 * string ("Bluray-1080p") and is not used, because the quality's name is the
 * key arr itself matches on.
 */
export function qualityEntries(body: unknown): QualityEntry[] {
  return (asArray(body) ?? []).flatMap((raw) => {
    const record = asRecord(raw);
    if (!record) return [];
    const quality = asRecord(record.quality);
    if (!quality) return [];
    const id = numberField(quality, "id");
    const name = typeof quality.name === "string" ? quality.name.trim() : null;
    return id !== null && name ? [{ id, name }] : [];
  });
}

export type Preset = {
  id: string;
  /** The profile's name in arr, and its identity for "never overwrite". */
  name: string;
  /** Candidate quality names, worst first. The ones this instance has are used. */
  qualities: readonly string[];
};

export const PRESETS: readonly Preset[] = [
  {
    id: "720p-efficient",
    name: "720p · efficient",
    qualities: ["WEBRip-720p", "WEBDL-720p", "Bluray-720p"],
  },
  {
    id: "1080p-efficient",
    name: "1080p · efficient",
    qualities: ["WEBRip-1080p", "WEBDL-1080p"],
  },
  {
    id: "1080p-best",
    name: "1080p · best",
    qualities: ["WEBRip-1080p", "WEBDL-1080p", "Bluray-1080p"],
  },
];

export type PresetBody = {
  name: string;
  upgradeAllowed: true;
  /** The best allowed quality: what arr stops upgrading at. */
  cutoff: number;
  items: { quality: { id: number }; allowed: boolean }[];
  /** Radarr v5 requires a `language` object on created quality profiles. */
  language?: Record<string, unknown>;
};

/**
 * The POST body for one preset, from this instance's own catalogue.
 *
 * Every quality the instance has is listed, allowed or not, so the profile is
 * complete rather than a fragment arr has to guess about. The cutoff is the
 * best quality the preset selected. Null means this instance has none of the
 * preset's qualities — a 720p preset on an instance that only defines 1080p —
 * and the caller skips it rather than posting an empty profile.
 */
export function presetBody(
  preset: Preset,
  catalogue: readonly QualityEntry[],
  extra?: { language?: Record<string, unknown> },
): PresetBody | null {
  const byName = new Map(catalogue.map((quality) => [quality.name.toLowerCase(), quality.id]));

  const allowed: number[] = [];
  for (const candidate of preset.qualities) {
    const id = byName.get(candidate.toLowerCase());
    if (id !== undefined && !allowed.includes(id)) allowed.push(id);
  }
  if (allowed.length === 0) return null;

  return {
    name: preset.name,
    upgradeAllowed: true,
    cutoff: allowed[allowed.length - 1]!,
    items: catalogue.map((quality) => ({ quality: { id: quality.id }, allowed: allowed.includes(quality.id) })),
    ...(extra?.language ? { language: extra.language } : {}),
  };
}

export type PresetPlan = {
  create: { preset: Preset; body: PresetBody }[];
  /** Presets whose name is already a profile: left exactly as they are. */
  existing: string[];
  /** Presets this instance has no qualities for. */
  unmatched: string[];
};

/** What is worth posting, against the profiles that already exist. */
export function planPresets(
  existingProfileNames: readonly string[],
  catalogue: readonly QualityEntry[],
): PresetPlan {
  const existing = new Set(existingProfileNames.map((name) => name.trim().toLowerCase()));

  const plan: PresetPlan = { create: [], existing: [], unmatched: [] };
  for (const preset of PRESETS) {
    const name = preset.name.toLowerCase();
    if (existing.has(name)) {
      plan.existing.push(preset.name);
      continue;
    }
    const body = presetBody(preset, catalogue);
    if (body === null) plan.unmatched.push(preset.name);
    else plan.create.push({ preset, body });
  }
  return plan;
}

export type PresetResult = {
  created: string[];
  existing: string[];
  unmatched: string[];
  failed: { name: string; failure: ArrFailure }[];
};

/**
 * Create whichever presets this instance is missing.
 *
 * Two reads, then one POST per missing preset — the only writes this app makes
 * outside a request. A failure on one preset does not stop the others, and
 * nothing is ever sent for a name that already exists.
 */
export async function provisionQualityPresets(
  type: IntegrationType,
  deps: ArrDeps = {},
): Promise<PresetResult | { ok: false; failure: ArrFailure }> {
  const [definitions, profiles, schema] = await Promise.all([
    arrRequest<unknown>(type, "/qualitydefinition", {}, deps),
    arrRequest<unknown>(type, "/qualityprofile", {}, deps),
    type === "radarr"
      ? arrRequest<unknown>(type, "/qualityprofile/schema", {}, deps)
      : Promise.resolve({ ok: false as const, failure: "notfound" as const }),
  ]);
  if (!definitions.ok) return { ok: false, failure: definitions.failure };
  if (!profiles.ok) return { ok: false, failure: profiles.failure };

  const existingProfiles = asArray(profiles.body) ?? [];
  const names = existingProfiles.flatMap((raw) => {
    const record = asRecord(raw);
    const name = record && typeof record.name === "string" ? record.name : null;
    return name ? [name] : [];
  });

  // Radarr v5 requires a `language` object on POST /qualityprofile. Prefer
  // `/qualityprofile/schema`, falling back to copying `language` from an existing profile.
  let language: Record<string, unknown> | undefined;
  if (type === "radarr") {
    const schemaLanguage = schema.ok ? asRecord(asRecord(schema.body)?.language) : null;
    if (schemaLanguage) {
      language = schemaLanguage;
    } else {
      for (const raw of existingProfiles) {
        const candidate = asRecord(asRecord(raw)?.language);
        if (candidate) {
          language = candidate;
          break;
        }
      }
    }
  }

  const plan = planPresets(names, qualityEntries(definitions.body));

  const created: string[] = [];
  const failed: { name: string; failure: ArrFailure }[] = [];
  for (const { preset, body } of plan.create) {
    const postBody = language ? { ...body, language } : body;
    const reply = await arrRequest(type, "/qualityprofile", { method: "POST", body: postBody }, deps);
    if (reply.ok) created.push(preset.name);
    else failed.push({ name: preset.name, failure: reply.failure });
  }

  return { created, existing: plan.existing, unmatched: plan.unmatched, failed };
}