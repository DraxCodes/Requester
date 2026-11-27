"use server";

import { revalidatePath } from "next/cache";
import { getSessionUser } from "@/server/auth/session";
import { integrationLabel, isIntegrationType, type IntegrationType } from "@/lib/integration";
import { saveStoredDefaults } from "@/server/arr";
import { listIntegrations } from "@/server/settings";

/**
 * The one write in this lane's admin surface.
 *
 * Like every server action, this is a public endpoint: the page's admin guard
 * does not cover it, so the session is re-checked here. A wrong profile is a
 * nuisance rather than a vulnerability, but an integration that does not exist
 * has nowhere to store the pair, so that is refused instead of written into a
 * row nobody will read.
 */

export type SetupState = { ok: boolean; message: string } | null;

function text(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function saveRequestDefaults(
  _previous: SetupState,
  formData: FormData,
): Promise<SetupState> {
  const current = await getSessionUser();
  if (current?.role !== "admin") {
    return { ok: false, message: "Only an admin can change request defaults." };
  }

  const raw = formData.get("type");
  const type: IntegrationType | null = isIntegrationType(raw) ? raw : null;
  if (!type) return { ok: false, message: "Unknown integration type." };

  if (!listIntegrations().some((row) => row.type === type)) {
    return { ok: false, message: `Add ${integrationLabel(type)} in Integrations first.` };
  }

  const qualityProfileId = Number(text(formData.get("qualityProfileId")));
  const rootFolder = text(formData.get("rootFolder"));

  if (!Number.isInteger(qualityProfileId) || qualityProfileId <= 0) {
    return { ok: false, message: "Pick a quality profile." };
  }
  if (!rootFolder) return { ok: false, message: "Pick a folder." };

  saveStoredDefaults(type, { qualityProfileId, rootFolder });
  revalidatePath("/requests");

  return { ok: true, message: `${integrationLabel(type)} requests are set up.` };
}