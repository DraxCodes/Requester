"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { getSessionUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { mediaServer } from "@/server/db/schema";
import {
  changeOwnPassword,
  changeRole,
  createAccount,
  deleteAccount,
  NOT_ADMIN_MESSAGE,
  resetUserPassword,
  revokeUserSessions,
  setBanned,
  type Actor,
} from "@/server/auth/users";
import { integrationLabel, isIntegrationType, type IntegrationType } from "@/lib/integration";
import { saveStoredDefaults } from "@/server/arr";
import { loadEnv } from "@/server/env";
import {
  clearMediaCheck,
  listMediaServers,
  mediaTestMessage,
  normalizeMediaServerUrl,
  saveMediaServer,
  syncPlex,
  testPlex,
  writeMediaCheck,
} from "@/server/library";
import {
  clearTmdbCredential,
  listIntegrations,
  removeIntegration,
  saveIntegration,
  saveTmdbCredential,
  testIntegration,
  testTmdbCredential,
  testUsedStoredRow,
  writeCheckStamp,
} from "@/server/settings";
import { loadEnv as readEnvForNotify } from "@/server/env";
import { clearNotifyTarget, notifyReady, readNotifyTarget, saveNotifyTarget } from "@/server/notify";
import { saveStorageFloorGb } from "@/server/capacity/floor";
import { saveApprovalSettings } from "@/server/capacity/approval";
import { provisionQualityPresets } from "@/server/arr/presets";
import { resolveUpdate } from "@/server/update";

/**
 * Settings writes.
 *
 * A server action is a public endpoint: the page's admin guard does not cover
 * it, so every action re-checks the session itself. Nothing here returns a
 * secret — only a sentence for the screen.
 */

export type SettingsState = { kind: "save" | "test" | "remove"; ok: boolean; message: string } | null;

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

  const intent = text(formData.get("intent"));
  const secret = text(formData.get("secret"));

  if (intent === "test") {
    const result = await testTmdbCredential(secret);
    return { kind: "test", ok: result.ok, message: result.message };
  }

  if (intent === "remove") {
    clearTmdbCredential();
    revalidatePath("/settings", "layout");
    revalidatePath("/");
    revalidatePath("/browse", "layout");
    const envFallback = Boolean(process.env.TMDB_API_KEY?.trim());
    return {
      kind: "remove",
      ok: true,
      message: envFallback
        ? "Saved TMDB key removed; TMDB_API_KEY from the environment is still active."
        : "TMDB key removed.",
    };
  }

  if (!secret.trim()) {
    return { kind: "save", ok: false, message: "Paste a TMDB key to save." };
  }

  const result = saveTmdbCredential(secret);
  if (!result.ok) return { kind: "save", ok: false, message: result.error };

  revalidatePath("/settings", "layout");
  revalidatePath("/");
  return { kind: "save", ok: true, message: "Saved. The next shelf load uses the new key." };
}

export type AccountsState = {
  kind: "create" | "role" | "ban" | "password" | "own-password" | "sessions" | "delete";
  ok: boolean;
  message: string;
} | null;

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

  const rawRole = text(formData.get("role")).trim() || "user";
  if (rawRole !== "admin" && rawRole !== "user") {
    return { kind: "create", ok: false, message: "Choose either admin or user." };
  }

  const result = await createAccount(
    actor,
    {
      name: text(formData.get("name")),
      email: text(formData.get("email")),
      password: text(formData.get("password")),
      role: rawRole,
    },
    { headers: await headers() },
  );
  if (!result.ok) return { kind: "create", ok: false, message: result.error };

  revalidatePath("/settings", "layout");
  return {
    kind: "create",
    ok: true,
    message:
      result.user.role === "admin"
        ? `${result.user.name} can sign in now as an admin with the password you set.`
        : `${result.user.name} can sign in now with the password you set.`,
  };
}

export async function updateRole(
  _previous: AccountsState,
  formData: FormData,
): Promise<AccountsState> {
  const actor = await currentActor();
  if (!actor || actor.role !== "admin") return { kind: "role", ok: false, message: NOT_ADMIN_MESSAGE };

  const userId = text(formData.get("userId"));
  const rawRole = text(formData.get("role"));
  if (rawRole !== "admin" && rawRole !== "user") {
    return { kind: "role", ok: false, message: "Choose either admin or user." };
  }
  const result = await changeRole(actor, userId, rawRole, { headers: await headers() });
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
  const intent = text(formData.get("intent"));
  if (intent !== "ban" && intent !== "unban") {
    return { kind: "ban", ok: false, message: "Unknown account action." };
  }
  const banned = intent === "ban";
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

export async function resetAccountPassword(
  _previous: AccountsState,
  formData: FormData,
): Promise<AccountsState> {
  const actor = await currentActor();
  if (!actor || actor.role !== "admin") return { kind: "password", ok: false, message: NOT_ADMIN_MESSAGE };

  const userId = text(formData.get("userId"));
  const password = text(formData.get("password"));
  const result = await resetUserPassword(actor, userId, password, { headers: await headers() });
  if (!result.ok) return { kind: "password", ok: false, message: result.error };

  revalidatePath("/settings", "layout");
  return {
    kind: "password",
    ok: true,
    message: `Password updated for ${result.user.name}.`,
  };
}

export async function changeAdminPassword(
  _previous: AccountsState,
  formData: FormData,
): Promise<AccountsState> {
  const actor = await currentActor();
  if (!actor || actor.role !== "admin") {
    return { kind: "own-password", ok: false, message: NOT_ADMIN_MESSAGE };
  }

  const currentPassword = text(formData.get("currentPassword"));
  const newPassword = text(formData.get("newPassword"));
  const confirmPassword = text(formData.get("confirmPassword"));

  if (formData.has("confirmPassword") && newPassword !== confirmPassword) {
    return { kind: "own-password", ok: false, message: "The new passwords don’t match." };
  }

  const result = await changeOwnPassword(
    actor,
    { currentPassword, newPassword },
    { headers: await headers() },
  );
  if (!result.ok) return { kind: "own-password", ok: false, message: result.error };

  revalidatePath("/settings", "layout");
  return { kind: "own-password", ok: true, message: "Your password has been updated." };
}

export async function revokeAccountSessions(
  _previous: AccountsState,
  formData: FormData,
): Promise<AccountsState> {
  const actor = await currentActor();
  if (!actor || actor.role !== "admin") {
    return { kind: "sessions", ok: false, message: NOT_ADMIN_MESSAGE };
  }

  const userId = text(formData.get("userId"));
  const result = await revokeUserSessions(actor, userId, { headers: await headers() });
  if (!result.ok) return { kind: "sessions", ok: false, message: result.error };

  revalidatePath("/settings", "layout");
  if (result.user.id === actor.id) {
    return {
      kind: "sessions",
      ok: true,
      message:
        result.revoked === 0
          ? "No other active sessions to sign out."
          : `Signed out ${result.revoked} other ${result.revoked === 1 ? "device" : "devices"}.`,
    };
  }
  return {
    kind: "sessions",
    ok: true,
    message:
      result.revoked === 0
        ? `${result.user.name} had no active sessions.`
        : `Signed out ${result.user.name} from ${result.revoked} ${result.revoked === 1 ? "device" : "devices"}.`,
  };
}

export async function removeAccount(
  _previous: AccountsState,
  formData: FormData,
): Promise<AccountsState> {
  const actor = await currentActor();
  if (!actor || actor.role !== "admin") {
    return { kind: "delete", ok: false, message: NOT_ADMIN_MESSAGE };
  }

  const userId = text(formData.get("userId"));
  const result = await deleteAccount(actor, userId, { headers: await headers() });
  if (!result.ok) return { kind: "delete", ok: false, message: result.error };

  revalidatePath("/settings", "layout");
  revalidatePath("/requests");
  return {
    kind: "delete",
    ok: true,
    message: `${result.user.name}’s account was deleted. Historical requests were kept.`,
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

  const rawIntent = text(formData.get("intent"));
  const intent = rawIntent === "test" ? "test" : rawIntent === "remove" ? "remove" : "save";
  const baseUrl = text(formData.get("baseUrl"));
  const secret = text(formData.get("secret"));
  const name = integrationLabel(type);

  if (intent === "remove") {
    removeIntegration(type);
    revalidatePath("/settings", "layout");
    revalidatePath("/");
    revalidatePath("/browse", "layout");
    return { kind: "remove", ok: true, message: `${name} removed.` };
  }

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
      revalidatePath("/settings", "layout");
    }

    return { kind: "test", ok: result.ok, message: result.message };
  }

  const result = saveIntegration({ type, label: text(formData.get("label")), baseUrl, secret });
  if (!result.ok) return { kind: "save", ok: false, message: result.error };

  revalidatePath("/settings", "layout");
  revalidatePath("/");
  return { kind: "save", ok: true, message: `${name} settings saved.` };
}

export type MediaServerState = { kind: "save" | "test" | "sync" | "remove"; ok: boolean; message: string } | null;

/**
 * The Plex block's intents.
 *
 * `Test` reads `/library/sections` and never writes a library row; `Sync now`
 * writes a full snapshot; `Save` stores the address and token; `Remove` deletes
 * the Plex row (cascading its cached library index) and clears the check stamp.
 * A check stamp is only written when the test described the saved row: a
 * rehearsal with a typed address must not vouch for an address nobody saved.
 */
export async function savePlex(
  _previous: MediaServerState,
  formData: FormData,
): Promise<MediaServerState> {
  if (!(await isAdmin())) {
    return { kind: "save", ok: false, message: "Only an admin can change settings." };
  }

  const intent = text(formData.get("intent"));
  const baseUrl = text(formData.get("baseUrl"));
  const secret = text(formData.get("secret"));
  const stored = listMediaServers().find((row) => row.kind === "plex") ?? null;

  if (intent === "remove") {
    getDb().delete(mediaServer).where(eq(mediaServer.kind, "plex")).run();
    clearMediaCheck("plex");
    revalidatePath("/settings", "layout");
    revalidatePath("/");
    revalidatePath("/browse", "layout");
    return { kind: "remove", ok: true, message: "Plex removed." };
  }

  if (intent === "test") {
    const url = normalizeMediaServerUrl(baseUrl);
    if (!url.ok) return { kind: "test", ok: false, message: url.error };

    if (stored !== null && !secret.trim() && url.value !== stored.baseUrl) {
      return {
        kind: "test",
        ok: false,
        message: "Paste the Plex token for the new address, then test again.",
      };
    }

    const usedStoredRow = stored !== null && !secret.trim() && url.value === stored.baseUrl;
    const result = await testPlex({ baseUrl: url.value, secret });
    if (usedStoredRow && result.attempted) {
      writeMediaCheck("plex", result.ok);
      revalidatePath("/settings", "layout");
    }
    return { kind: "test", ok: result.ok, message: mediaTestMessage(result) };
  }

  if (intent === "sync") {
    if (!stored) {
      return { kind: "sync", ok: false, message: "Save the Plex address and token first, then sync." };
    }

    const result = await syncPlex();
    if (!result.ok) {
      return {
        kind: "sync",
        ok: false,
        message:
          result.failure === "refused"
            ? "Plex rejected that token. Paste a new one and save, then sync again."
            : result.failure === "notfound"
              ? "That address answered, but not with a Plex library. Check the URL and port."
              : "Couldn’t reach Plex. The last synced library is still showing.",
      };
    }

    revalidatePath("/");
    revalidatePath("/browse");
    revalidatePath("/settings", "layout");
    return {
      kind: "sync",
      ok: true,
      message: `Synced ${result.titles.toLocaleString("en-US")} ${result.titles === 1 ? "title" : "titles"}.`,
    };
  }

  const result = saveMediaServer({
    kind: "plex",
    label: text(formData.get("label")),
    baseUrl,
    secret,
  });
  if (!result.ok) return { kind: "save", ok: false, message: result.error };

  revalidatePath("/settings", "layout");
  return {
    kind: "save",
    ok: true,
    message: "Plex settings saved. Sync now to tag what you already have.",
  };
}

/**
 * The alerts webhook. An empty field turns notifications off rather than saving
 * nothing — "off" has to be reachable from the same control that turns it on.
 */
export async function saveNotify(_previous: SettingsState, formData: FormData): Promise<SettingsState> {
  if (!(await isAdmin())) return { kind: "save", ok: false, message: NOT_ADMIN_MESSAGE };

  const raw = text(formData.get("webhook"));
  if (raw.trim() === "") {
    clearNotifyTarget();
    revalidatePath("/settings/integrations");
    const active = readNotifyTarget();
    return {
      kind: "save",
      ok: true,
      message: active
        ? "Saved webhook cleared; NOTIFY_WEBHOOK_URL from the environment is still active."
        : "Alerts are off.",
    };
  }

  const saved = saveNotifyTarget(raw);
  if (!saved.ok) return { kind: "save", ok: false, message: saved.error };

  revalidatePath("/settings/integrations");
  return { kind: "save", ok: true, message: "Saved. Send a test to prove the channel." };
}

/** Posts through the same path a completed request uses, so the test is real. */
export async function testNotify(): Promise<SettingsState> {
  if (!(await isAdmin())) return { kind: "test", ok: false, message: NOT_ADMIN_MESSAGE };

  const result = await notifyReady({
    title: "Test message",
    year: null,
    mediaType: "movie",
    href: readEnvForNotify().baseUrl,
  });

  if (!result) return { kind: "test", ok: false, message: "No webhook is set yet." };
  if (result.ok) return { kind: "test", ok: true, message: "Test sent." };
  return {
    kind: "test",
    ok: false,
    message:
      result.failure === "unreachable"
        ? "Could not reach that address."
        : "That address refused the message.",
  };
}

/**
 * How much room a request must leave behind.
 *
 * Arr's own `/diskspace` is the only source for the numbers, so this is a
 * threshold rather than a measurement: 0 turns the warning off, and anything
 * above zero makes a request that would eat into it stop and ask first. The
 * sentence below repeats the number back, because "Saved." after a field you
 * edited is the kind of confirmation that hides a typo.
 */
export async function saveStorageFloor(_previous: SettingsState, formData: FormData): Promise<SettingsState> {
  if (!(await isAdmin())) return { kind: "save", ok: false, message: NOT_ADMIN_MESSAGE };

  const raw = text(formData.get("floorGb")).trim();
  const value = raw === "" ? Number.NaN : Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 1_000_000) {
    return { kind: "save", ok: false, message: "Give a number of gigabytes, or 0 to turn the warning off." };
  }

  saveStorageFloorGb(value);
  // The warning shows on browse and on the title page; both are re-rendered so
  // the new threshold is in force without a hard reload.
  revalidatePath("/settings/integrations");
  revalidatePath("/browse", "layout");

  const gb = Math.round(value);
  return {
    kind: "save",
    ok: true,
    message: gb === 0 ? "The storage warning is off." : `Requests will keep ${gb} GB free.`,
  };
}

/**
 * What may reach arr without a person.
 *
 * Two numbers per media type and two switches, saved as app settings — a policy,
 * not a migration. Every number repeats back in the sentence, for the same
 * reason the floor does: a confirmation that cannot disagree with the field
 * hides a typo. Zero is a real answer for any of them and removes that trigger.
 */
export async function saveApproval(_previous: SettingsState, formData: FormData): Promise<SettingsState> {
  if (!(await isAdmin())) return { kind: "save", ok: false, message: NOT_ADMIN_MESSAGE };

  const number = (field: string, max: number): number | null => {
    const raw = text(formData.get(field)).trim();
    const value = raw === "" ? Number.NaN : Number(raw);
    return Number.isFinite(value) && value >= 0 && value <= max ? value : null;
  };

  const capGb = number("capGb", 1_000_000);
  const percentOfFree = number("percentOfFree", 100);
  const tvCapGb = number("tvCapGb", 1_000_000);
  const tvPercentOfFree = number("tvPercentOfFree", 100);

  if (capGb === null || tvCapGb === null) {
    return { kind: "save", ok: false, message: "Give each size limit in gigabytes, or 0 to turn that limit off." };
  }
  if (percentOfFree === null || tvPercentOfFree === null) {
    return { kind: "save", ok: false, message: "Give each percentage between 0 and 100, or 0 to turn that limit off." };
  }

  const autoMovie = formData.get("autoMovie") === "on";
  const autoTv = formData.get("autoTv") === "on";
  saveApprovalSettings({ capGb, percentOfFree, tvCapGb, tvPercentOfFree, autoMovie, autoTv });

  // Both surfaces read the policy: the ask path decides with it, and the queue
  // is written by it. Either can change from this one save.
  revalidatePath("/settings/integrations");
  revalidatePath("/requests");

  const limits = (gb: number, percent: number): string | null => {
    const parts = [gb > 0 ? `over ${Math.round(gb)} GB` : null, percent > 0 ? `over ${Math.round(percent)}% of free space` : null].filter(
      (part): part is string => part !== null,
    );
    return parts.length > 0 ? parts.join(" or ") : null;
  };

  const describeKind = (
    auto: boolean,
    kindLimits: string | null,
    pluralNoun: string,
    singularNoun: string,
    appName: string,
    capitalize: boolean,
  ): string => {
    const cap = (sentence: string) =>
      capitalize ? `${sentence[0]!.toUpperCase()}${sentence.slice(1)}` : sentence;
    if (!auto) return cap(`every ${singularNoun} waits`);
    if (!kindLimits) return cap(`every ${singularNoun} goes straight to ${appName}`);
    return cap(`${pluralNoun} wait ${kindLimits}`);
  };

  const filmLimits = limits(capGb, percentOfFree);
  const tvLimits = limits(tvCapGb, tvPercentOfFree);
  const films = describeKind(autoMovie, filmLimits, "films", "film", "Radarr", true);
  const series = describeKind(autoTv, tvLimits, "series", "series", "Sonarr", false);

  return { kind: "save", ok: true, message: `${films}; ${series}.` };
}

export type PresetsState = { ok: boolean; message: string } | null;

/**
 * Create the app's own quality profiles in one arr.
 *
 * An admin action, and the only write this app makes to arr outside a request.
 * Existing profiles are never touched — the preset's name is its identity — and
 * a preset this instance has no qualities for is skipped and said out loud,
 * because a profile with nothing allowed would look like a success and behave
 * like a trap.
 */
export async function createQualityPresets(_previous: PresetsState, formData: FormData): Promise<PresetsState> {
  if (!(await isAdmin())) return { ok: false, message: NOT_ADMIN_MESSAGE };

  const type = asType(formData.get("type"));
  if (!type) return { ok: false, message: "Unknown integration type." };

  const result = await provisionQualityPresets(type);
  if ("ok" in result) {
    const name = integrationLabel(type);
    const sentence =
      result.failure === "unconfigured"
        ? `${name} isn’t connected yet.`
        : result.failure === "refused"
          ? `${name} rejected the API key.`
          : result.failure === "unreachable"
            ? `Couldn’t reach ${name}.`
            : `${name} wouldn’t answer. Try again in a moment.`;
    return { ok: false, message: sentence };
  }

  // The setup panel lists these profiles as choices, so it is re-rendered too.
  revalidatePath("/settings/integrations");
  revalidatePath("/requests");

  const parts = [
    result.created.length > 0 ? `Added ${result.created.join(", ")}.` : null,
    result.existing.length > 0
      ? `${result.existing.join(", ")} ${result.existing.length === 1 ? "was" : "were"} already there.`
      : null,
    result.unmatched.length > 0
      ? `Skipped ${result.unmatched.join(", ")}: ${integrationLabel(type)} has none of those qualities.`
      : null,
    result.failed.length > 0 ? `Couldn’t add ${result.failed.map((entry) => entry.name).join(", ")}.` : null,
  ].filter((part): part is string => part !== null);

  return { ok: result.failed.length === 0, message: parts.length > 0 ? parts.join(" ") : "Nothing to do." };
}

export async function saveIntegrationDefaults(
  _previous: SettingsState,
  formData: FormData,
): Promise<SettingsState> {
  if (!(await isAdmin())) {
    return { kind: "save", ok: false, message: "Only an admin can change request defaults." };
  }

  const type = asType(formData.get("type"));
  if (!type) return { kind: "save", ok: false, message: "Unknown integration type." };

  if (!listIntegrations().some((row) => row.type === type)) {
    return { kind: "save", ok: false, message: `Add ${integrationLabel(type)} in Integrations first.` };
  }

  const qualityProfileId = Number(text(formData.get("qualityProfileId")).trim());
  const rootFolder = text(formData.get("rootFolder")).trim();

  if (!Number.isInteger(qualityProfileId) || qualityProfileId <= 0) {
    return { kind: "save", ok: false, message: "Pick a quality profile." };
  }
  if (!rootFolder) return { kind: "save", ok: false, message: "Pick a folder." };

  saveStoredDefaults(type, { qualityProfileId, rootFolder });
  revalidatePath("/settings/integrations");
  revalidatePath("/requests");

  return { kind: "save", ok: true, message: `${integrationLabel(type)} defaults saved.` };
}
