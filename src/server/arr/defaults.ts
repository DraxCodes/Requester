import { eq } from "drizzle-orm";
import { integration } from "@/server/db/schema";
import { getDb } from "@/server/db";
import type { IntegrationType } from "@/server/settings";
import { arrRequest, asArray, asRecord, locate, numberField, type ArrDeps, type ArrFailure } from "./client";

/**
 * Per-baseUrl cache for whether a Sonarr instance supports `/languageprofile`.
 * Sonarr v4 removed the endpoint and responds 404 on every request; caching
 * that result avoids a wasted 404 round-trip on every Sonarr v4 operation.
 */
const languageProfileSupport = new Map<string, boolean>();

/** Test seam: forget cached Sonarr `/languageprofile` capability probes. */
export function resetLanguageProfileCache(): void {
  languageProfileSupport.clear();
}

/**
 * The pair a request needs, and where it comes from.
 *
 * `integration.quality_profile_id` and `integration.root_folder` have existed
 * since the foundation and were never written by anything. They are the reserved
 * home for this: the admin picks once, every request uses it, and no per-request
 * row copies it — the council rejected the copy because it drifts the moment the
 * admin changes the pair.
 *
 * Nothing here guesses. On this project's own Radarr the first profile is `Any`,
 * which is not what anybody means by a good default, so an unset pair is a
 * designed state that says so rather than a silent choice.
 */

export type ArrDefaults = {
  qualityProfileId: number;
  rootFolder: string;
  /** Sonarr only, and only when the instance still has language profiles. */
  languageProfileId: number | null;
};

export type ArrChoices = {
  qualityProfiles: { id: number; name: string }[];
  rootFolders: { path: string; freeSpace: number }[];
  languageProfiles: { id: number; name: string }[];
};

/** SQLite only: what the admin saved, or null when they have not. */
export function storedDefaults(type: IntegrationType): { qualityProfileId: number; rootFolder: string } | null {
  const row = getDb().select().from(integration).where(eq(integration.type, type)).get();
  if (!row) return null;
  if (row.qualityProfileId === null || !row.rootFolder) return null;
  return { qualityProfileId: row.qualityProfileId, rootFolder: row.rootFolder };
}

/**
 * Writes the admin's choice. The caller has already required an admin; this
 * function does not read the session, because it has no request context.
 */
export function saveStoredDefaults(
  type: IntegrationType,
  choice: { qualityProfileId: number; rootFolder: string },
): void {
  if (type === "sonarr") {
    const location = locate("sonarr");
    if (location) languageProfileSupport.delete(location.baseUrl);
  }
  getDb()
    .update(integration)
    .set({ qualityProfileId: choice.qualityProfileId, rootFolder: choice.rootFolder, updatedAt: new Date() })
    .where(eq(integration.type, type))
    .run();
}

/** The option lists the setup panel shows. One round of three parallel reads. */
export async function listChoices(
  type: IntegrationType,
  deps: ArrDeps = {},
): Promise<{ ok: true; choices: ArrChoices } | { ok: false; failure: ArrFailure }> {
  const baseUrl = type === "sonarr" ? locate("sonarr")?.baseUrl ?? null : null;
  const skipLanguage = type !== "sonarr" || (baseUrl !== null && languageProfileSupport.get(baseUrl) === false);

  const [profiles, roots, languages] = await Promise.all([
    arrRequest<unknown>(type, "/qualityprofile", {}, deps),
    arrRequest<unknown>(type, "/rootfolder", {}, deps),
    // Sonarr v4 dropped language profiles; a 404 here is "this instance has none",
    // not a failure, so the read is allowed to fail quietly and is cached per baseUrl.
    skipLanguage
      ? Promise.resolve({ ok: false as const, failure: "notfound" as const })
      : arrRequest<unknown>(type, "/languageprofile", {}, deps),
  ]);

  if (!skipLanguage && baseUrl !== null) {
    if (languages.ok) languageProfileSupport.set(baseUrl, true);
    else if (languages.failure === "notfound") languageProfileSupport.set(baseUrl, false);
  }

  if (!profiles.ok) return { ok: false, failure: profiles.failure };
  if (!roots.ok) return { ok: false, failure: roots.failure };

  const profileList = asArray(profiles.body) ?? [];
  const rootList = asArray(roots.body) ?? [];

  return {
    ok: true,
    choices: {
      qualityProfiles: profileList.flatMap((entry) => {
        const record = asRecord(entry);
        const id = record ? numberField(record, "id") : null;
        const name = record && typeof record.name === "string" ? record.name : null;
        return id !== null && name ? [{ id, name }] : [];
      }),
      rootFolders: rootList.flatMap((entry) => {
        const record = asRecord(entry);
        const path = record && typeof record.path === "string" ? record.path : null;
        if (!path) return [];
        return [{ path, freeSpace: numberField(record!, "freeSpace") ?? 0 }];
      }),
      languageProfiles: languages.ok
        ? (asArray(languages.body) ?? []).flatMap((entry) => {
            const record = asRecord(entry);
            const id = record ? numberField(record, "id") : null;
            const name = record && typeof record.name === "string" ? record.name : null;
            return id !== null && name ? [{ id, name }] : [];
          })
        : [],
    },
  };
}

/**
 * What an add needs, or null when the admin has not chosen yet.
 *
 * The language profile is resolved here rather than stored: it is only needed
 * for Sonarr, only when the instance has any, and it is the one arr fact that
 * varies by version.
 */
export async function resolveDefaults(type: IntegrationType, deps: ArrDeps = {}): Promise<ArrDefaults | null> {
  const stored = storedDefaults(type);
  if (!stored) return null;

  let languageProfileId: number | null = null;
  if (type === "sonarr") {
    const baseUrl = locate("sonarr")?.baseUrl ?? null;
    if (baseUrl === null || languageProfileSupport.get(baseUrl) !== false) {
      const languages = await arrRequest<unknown>(type, "/languageprofile", {}, deps);
      if (languages.ok) {
        if (baseUrl !== null) languageProfileSupport.set(baseUrl, true);
        const first = asArray(languages.body)?.[0];
        const record = first ? asRecord(first) : null;
        languageProfileId = record ? numberField(record, "id") : null;
      } else if (languages.failure === "notfound" && baseUrl !== null) {
        languageProfileSupport.set(baseUrl, false);
      }
    }
  }

  return { ...stored, languageProfileId };
}