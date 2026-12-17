import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { decryptSecret, encryptSecret, maskSecret } from "@/server/crypto";
import { getDb } from "@/server/db";
import { integration } from "@/server/db/schema";
import { integrationLabel, type IntegrationType } from "@/lib/integration";
import { clearCheckStamp } from "./checks";
import { normalizeArrBaseUrl } from "./url";

export type { IntegrationType };

/**
 * Radarr and Sonarr instances, as rows.
 *
 * The plaintext key exists for exactly two moments: when it is pasted in, and
 * when a connection test or a future request uses it. Everything that leaves
 * this module for a browser carries `maskSecret` output instead.
 */

export type IntegrationSummary = {
  id: string;
  type: IntegrationType;
  label: string;
  baseUrl: string;
  maskedSecret: string;
  /** False when `ENCRYPTION_KEY` changed and the stored value no longer opens. */
  readable: boolean;
  /** The last successful Sonarr library snapshot; null for Radarr and never-synced rows. */
  librarySyncedAt: Date | null;
  /** Why the last library snapshot failed, as an enum id. */
  libraryError: string | null;
  updatedAt: Date;
};

type IntegrationRow = typeof integration.$inferSelect;

function secretMask(encrypted: string): { masked: string; readable: boolean } {
  try {
    return { masked: maskSecret(decryptSecret(encrypted)), readable: true };
  } catch {
    return { masked: "unreadable", readable: false };
  }
}

function toSummary(row: IntegrationRow): IntegrationSummary {
  const secret = secretMask(row.secretEnc);
  return {
    id: row.id,
    type: row.type,
    label: row.label,
    baseUrl: row.baseUrl,
    maskedSecret: secret.masked,
    readable: secret.readable,
    librarySyncedAt: row.librarySyncedAt,
    libraryError: row.libraryError ?? null,
    updatedAt: row.updatedAt,
  };
}

export function listIntegrations(): IntegrationSummary[] {
  return getDb()
    .select()
    .from(integration)
    .all()
    .map(toSummary)
    .sort((left, right) => left.type.localeCompare(right.type));
}

/** Server-side only: the plaintext a connection test or a request needs. */
export function readIntegrationSecret(type: IntegrationType): string | null {
  const row = getDb().select().from(integration).where(eq(integration.type, type)).get();
  if (!row) return null;
  try {
    return decryptSecret(row.secretEnc);
  } catch {
    return null;
  }
}

export type SaveIntegrationInput = {
  type: IntegrationType;
  label: string;
  baseUrl: string;
  /** Blank means "keep the stored key", which is what a masked field submits. */
  secret: string;
};

export type SaveIntegrationResult =
  | { ok: true }
  | { ok: false; error: string; field?: "label" | "baseUrl" | "secret" };

export function saveIntegration(input: SaveIntegrationInput): SaveIntegrationResult {
  const type = input.type;
  const label = input.label.trim() || integrationLabel(type);
  if (label.length > 60) {
    return { ok: false, error: "Keep the label under 60 characters.", field: "label" };
  }

  const url = normalizeArrBaseUrl(input.baseUrl);
  if (!url.ok) return { ok: false, error: url.error, field: "baseUrl" };

  const secret = input.secret.trim();
  const now = new Date();
  const db = getDb();

  try {
    const outcome = db.transaction((tx): SaveIntegrationResult => {
      const existing = tx.select().from(integration).where(eq(integration.type, type)).get();
      if (!existing && !secret) {
        return { ok: false, error: `Paste the ${integrationLabel(type)} API key first.`, field: "secret" };
      }

      if (existing) {
        const readable = secretMask(existing.secretEnc).readable;
        if (!secret && !readable) {
          return {
            ok: false,
            error: `The stored ${integrationLabel(type)} API key can’t be read with the current ENCRYPTION_KEY. Paste it again to replace it.`,
            field: "secret",
          };
        }

        const baseUrlChanged = existing.baseUrl !== url.value;
        tx.update(integration)
          .set({
            label,
            baseUrl: url.value,
            ...(secret ? { secretEnc: encryptSecret(secret) } : {}),
            ...(baseUrlChanged ? { qualityProfileId: null, rootFolder: null } : {}),
            updatedAt: now,
          })
          .where(eq(integration.id, existing.id))
          .run();
      } else {
        tx.insert(integration)
          .values({
            id: randomUUID(),
            type,
            label,
            baseUrl: url.value,
            secretEnc: encryptSecret(secret),
            createdAt: now,
            updatedAt: now,
          })
          .run();
      }

      return { ok: true };
    });

    if (!outcome.ok) return outcome;
  } catch {
    return { ok: false, error: "Could not save the integration. Check the container logs." };
  }

  // The old test result described the row that just changed. Clear it here, in
  // the only writer of that row, so no caller can forget to.
  clearCheckStamp(type);
  return { ok: true };
}

export function removeIntegration(type: IntegrationType): boolean {
  const db = getDb();
  const removed = db.transaction((tx) => {
    const result = tx.delete(integration).where(eq(integration.type, type)).run();
    return result.changes > 0;
  });
  clearCheckStamp(type);
  return removed;
}