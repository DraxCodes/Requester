"use server";

import { revalidatePath } from "next/cache";
import { syncSonarrLibrary } from "@/server/arr/library";
import { getSessionUser } from "@/server/auth/session";
import { listMediaServers, syncPlex } from "@/server/library";
import { listIntegrations } from "@/server/settings";

/**
 * The vault's one admin write.
 *
 * A server action is a public endpoint, so it re-reads the session: the page's
 * `requireAdmin()` does not cover it. The action never prints a URL, a body or
 * a key; it returns a sentence for the screen.
 *
 * Plex and Sonarr sync independently. One failing must not stop the other, and
 * a failed half keeps its previous snapshot. The request path also refreshes
 * Plex titles, but only this admin action sweeps playback history.
 */

export type VaultRefreshState = { ok: boolean; message: string } | null;

function titleCount(count: number): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? "title" : "titles"}`;
}

export async function refreshVault(
  _previous: VaultRefreshState,
  _formData: FormData,
): Promise<VaultRefreshState> {
  const current = await getSessionUser();
  if (!current || current.role !== "admin") {
    return { ok: false, message: "Only an admin can refresh the vault." };
  }

  const plex = listMediaServers().find((row) => row.kind === "plex") ?? null;
  const sonarr = listIntegrations().find((row) => row.type === "sonarr") ?? null;
  if ((!plex || !plex.readable) && (!sonarr || !sonarr.readable)) {
    return { ok: false, message: "Configure Plex or Sonarr on Integrations first." };
  }

  const parts: string[] = [];
  let anySuccess = false;

  if (plex?.readable) {
    const result = await syncPlex();
    if (result.ok) {
      anySuccess = true;
      parts.push(`Synced ${titleCount(result.titles)}.`);
      if (result.history && !result.history.ok) {
        parts.push("Playback history couldn’t be read; its last snapshot is still showing.");
      }
    } else {
      parts.push(
        result.failure === "refused"
          ? "Plex rejected the stored token; its last synced library is still showing."
          : result.failure === "notfound"
            ? "That Plex address didn’t answer with a library; its last synced library is still showing."
            : "Couldn’t reach Plex; its last synced library is still showing.",
      );
    }
  }

  if (sonarr?.readable) {
    const result = await syncSonarrLibrary();
    if (result.ok) {
      anySuccess = true;
      parts.push(
        `Sonarr reported ${result.series === 1 ? "1 series" : `${result.series} series`} and ${
          result.episodes === 1 ? "1 upcoming episode" : `${result.episodes} upcoming episodes`
        }.`,
      );
    } else {
      parts.push(
        result.failure === "refused"
          ? "Sonarr rejected the stored API key; its last snapshot is still showing."
          : "Couldn’t read Sonarr; its last snapshot is still showing.",
      );
    }
  }

  revalidatePath("/settings/vault");
  revalidatePath("/");
  revalidatePath("/browse", "layout");
  revalidatePath("/settings", "layout");
  return { ok: anySuccess, message: parts.join(" ") };
}