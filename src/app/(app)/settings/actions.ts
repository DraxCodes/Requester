"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { getSessionUser } from "@/server/auth/session";
import {
  changeRole,
  createAccount,
  NOT_ADMIN_MESSAGE,
  setBanned,
  type Actor,
} from "@/server/auth/users";
import { integrationLabel, isIntegrationType, type IntegrationType } from "@/lib/integration";
import { loadEnv } from "@/server/env";
import {
  listIntegrations,
  saveIntegration,
  saveTmdbCredential,
  testIntegration,
  testUsedStoredRow,
  writeCheckStamp,
} from "@/server/settings";
import { resolveUpdate } from "@/server/update";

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

async function currentActor(): Promise<Actor | null> {
  const current = await getSessionUser();
  if (!current) return null;
  return { id: current.id, role: current.role };
}

async function isAdmin(): Promise<boolean> {
  return (await currentActor())?.role === "admin";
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

  revalidatePath("/settings", "layout");
  revalidatePath("/");
  return { kind: "save", ok: true, message: "Saved. The next shelf load uses the new key." };
}

export type AccountsState = { kind: "create" | "role" | "ban"; ok: boolean; message: string } | null;

/**
 * Account actions. Like every settings action, each one re-reads the session:
 * the page's guard does not cover a server action, which is a public endpoint.
 */
export async function addAccount(
  _previous: AccountsState,
  formData: FormData,
): Promise<AccountsState> {
  const actor = await currentActor();
  if (!actor || actor.role !== "admin") return { kind: "create", ok: false, message: NOT_ADMIN_MESSAGE };

  const result = await createAccount(
    actor,
    {
      name: text(formData.get("name")),
      email: text(formData.get("email")),
      password: text(formData.get("password")),
    },
    { headers: await headers() },
  );
  if (!result.ok) return { kind: "create", ok: false, message: result.error };

  revalidatePath("/settings", "layout");
  return {
    kind: "create",
    ok: true,
    message: `${result.user.name} can sign in now with the password you set.`,
  };
}

export async function updateRole(
  _previous: AccountsState,
  formData: FormData,
): Promise<AccountsState> {
  const actor = await currentActor();
  if (!actor || actor.role !== "admin") return { kind: "role", ok: false, message: NOT_ADMIN_MESSAGE };

  const userId = text(formData.get("userId"));
  const role = text(formData.get("role")) === "admin" ? "admin" : "user";
  const result = await changeRole(actor, userId, role, { headers: await headers() });
  if (!result.ok) return { kind: "role", ok: false, message: result.error };

  revalidatePath("/settings", "layout");
  return {
    kind: "role",
    ok: true,
    message:
      result.user.role === "admin"
        ? `${result.user.name} is now an admin.`
        : `${result.user.name} is a user again.`,
  };
}

export async function setAccountBanned(
  _previous: AccountsState,
  formData: FormData,
): Promise<AccountsState> {
  const actor = await currentActor();
  if (!actor || actor.role !== "admin") return { kind: "ban", ok: false, message: NOT_ADMIN_MESSAGE };

  const userId = text(formData.get("userId"));
  const banned = text(formData.get("intent")) === "ban";
  const result = await setBanned(actor, userId, banned, { headers: await headers() });
  if (!result.ok) return { kind: "ban", ok: false, message: result.error };

  revalidatePath("/settings", "layout");
  return {
    kind: "ban",
    ok: true,
    message: banned
      ? `${result.user.name} is banned and signed out.`
      : `${result.user.name} can sign in again.`,
  };
}

/**
 * "Check now": the same guards as a load-time check, with the freshness window
 * bypassed because the admin asked. A non-admin gets nothing and writes nothing.
 */
export async function checkUpdate(): Promise<void> {
  if (!(await isAdmin())) return;

  const env = loadEnv();
  await resolveUpdate({
    manifestUrl: env.updateManifestUrl,
    appVersion: env.appVersion,
    force: true,
  });

  revalidatePath("/settings", "layout");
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
    // A stamp describes a saved row, so it is written only when this test used
    // one: the key field was blank and the address still matches what is stored.
    // A rehearsal with typed values must not vouch for an address nobody saved.
    const stored = listIntegrations().find((row) => row.type === type) ?? null;
    const usedStoredRow = testUsedStoredRow({
      secret,
      baseUrl,
      storedBaseUrl: stored?.baseUrl ?? null,
    });

    const result = await testIntegration({ type, baseUrl, secret });
    // `attempted` is false when nothing was sent (a bad URL, or a stored key that
    // no longer decrypts). Stamping that would say a check failed when none ran.
    if (usedStoredRow && result.attempted) {
      writeCheckStamp(type, { ok: result.ok, version: result.version ?? null });
    }

    return { kind: "test", ok: result.ok, message: result.message };
  }

  const result = saveIntegration({ type, label: text(formData.get("label")), baseUrl, secret });
  if (!result.ok) return { kind: "save", ok: false, message: result.error };

  revalidatePath("/settings", "layout");
  revalidatePath("/");
  return { kind: "save", ok: true, message: `${name} settings saved.` };
}