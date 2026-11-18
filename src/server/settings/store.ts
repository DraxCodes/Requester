import { appSetting } from "@/server/db/schema";
import { eq } from "drizzle-orm";
import { getDb } from "@/server/db";

/**
 * The non-secret half of settings storage. `app_setting` is key/value on
 * purpose: a new setting is a new key, not a migration.
 */

export function readSetting(key: string): string | null {
  const row = getDb().select().from(appSetting).where(eq(appSetting.key, key)).get();
  return row?.value ?? null;
}

export function writeSetting(key: string, value: string): void {
  const now = new Date();
  getDb()
    .insert(appSetting)
    .values({ key, value, updatedAt: now })
    .onConflictDoUpdate({ target: appSetting.key, set: { value, updatedAt: now } })
    .run();
}

export function removeSetting(key: string): void {
  getDb().delete(appSetting).where(eq(appSetting.key, key)).run();
}