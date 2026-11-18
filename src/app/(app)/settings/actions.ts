"use server";

import { revalidatePath } from "next/cache";
import { getSessionUser } from "@/server/auth/session";
import { integrationLabel, isIntegrationType, type IntegrationType } from "@/lib/integration";
import {
  saveIntegration,
  saveTmdbCredential,
  testIntegration,
} from "@/server/settings";

/**
 * Settings writes.
 *
 * A server action is a public endpoint: the page's admin guard does not cover
 * it, so every action re-checks the session itself. Nothing here returns a
 * secret — only a sentence for the screen.
 */

export type SettingsState = { kind: "save" | "test"; ok: boolean; message: string } | null;

function asType(value: FormDataEntryValue | null): IntegrationType | null {
  return isIntegrationType(value) ? value : null;
}

async function isAdmin(): Promise<boolean> {
  const current = await getSessionUser();
  return current?.role === "admin";
}

function text(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value : "";
}

export async function saveTmdb(_previous: SettingsState, formData: FormData): Promise<SettingsState> {
  if (!(await isAdmin())) {
    return { kind: "save", ok: false, message: "Only an admin can change settings." };
  }

  const secret = text(formData.get("secret"));
  if (!secret.trim()) {
    return { kind: "save", ok: false, message: "Paste a TMDB key to save." };
  }

  const result = saveTmdbCredential(secret);
  if (!result.ok) return { kind: "save", ok: false, message: result.error };

  revalidatePath("/settings");
  revalidatePath("/");
  return { kind: "save", ok: true, message: "Saved. The next shelf load uses the new key." };
}

export async function saveArr(_previous: SettingsState, formData: FormData): Promise<SettingsState> {
  if (!(await isAdmin())) {
    return { kind: "save", ok: false, message: "Only an admin can change settings." };
  }

  const type = asType(formData.get("type"));
  if (!type) return { kind: "save", ok: false, message: "Unknown integration type." };

  const intent = text(formData.get("intent")) === "test" ? "test" : "save";
  const baseUrl = text(formData.get("baseUrl"));
  const secret = text(formData.get("secret"));
  const name = integrationLabel(type);

  if (intent === "test") {
    const result = await testIntegration({ type, baseUrl, secret });
    return { kind: "test", ok: result.ok, message: result.message };
  }

  const result = saveIntegration({ type, label: text(formData.get("label")), baseUrl, secret });
  if (!result.ok) return { kind: "save", ok: false, message: result.error };

  revalidatePath("/settings");
  revalidatePath("/");
  return { kind: "save", ok: true, message: `${name} settings saved.` };
}