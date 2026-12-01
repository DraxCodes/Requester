import { readSetting, writeSetting } from "@/server/settings/store";

/**
 * How much room the household wants left on the disk requests land on.
 *
 * One number, app-wide, because it is a policy about the *household's* storage
 * rather than about one arr. Twenty gigabytes is the default the roadmap
 * committed to: enough for a week of ordinary grabbing without a person having
 * to think about it. Zero is a real answer — it turns the warning off — so the
 * knob can be turned rather than worked around.
 *
 * Stored as a plain `app_setting` key: a new setting is a key, not a migration.
 */

export const DEFAULT_STORAGE_FLOOR_GB = 20;

const FLOOR_KEY = "storage.floorGb";

/** The floor in whole gigabytes. 0 means the warning is off. */
export function readStorageFloorGb(): number {
  const raw = readSetting(FLOOR_KEY);
  if (raw === null) return DEFAULT_STORAGE_FLOOR_GB;

  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return DEFAULT_STORAGE_FLOOR_GB;
  return Math.min(Math.round(value), 1_000_000);
}

/**
 * The floor in bytes, or null when there is nothing to enforce.
 *
 * Null is the honest shape for "off": every caller that compares against it
 * would have to invent a meaning for zero otherwise.
 */
export function readStorageFloorBytes(): number | null {
  const gb = readStorageFloorGb();
  return gb > 0 ? gb * 1024 ** 3 : null;
}

export function saveStorageFloorGb(gb: number): void {
  writeSetting(FLOOR_KEY, String(Math.round(gb)));
}
