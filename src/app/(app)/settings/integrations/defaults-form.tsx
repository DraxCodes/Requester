"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { integrationLabel, type IntegrationType } from "@/lib/integration";
import { saveIntegrationDefaults, type SettingsState } from "../actions";

function SaveDefaultsButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="outline" size="sm" disabled={pending}>
      {pending ? "Saving…" : "Save defaults"}
    </Button>
  );
}

/**
 * Quality profile and root folder selectors for one arr instance.
 *
 * Reuses the same `saveStoredDefaults` seam as `/requests?setup=1` so an admin
 * can configure or adjust request defaults directly from Integrations.
 */
export function DefaultsForm({
  type,
  current,
  qualityProfiles,
  rootFolders,
}: {
  type: IntegrationType;
  current: { qualityProfileId: number; rootFolder: string } | null;
  qualityProfiles: { id: number; name: string }[];
  rootFolders: { path: string; freeLabel: string }[];
}) {
  const [state, action] = useActionState<SettingsState, FormData>(saveIntegrationDefaults, null);
  const name = integrationLabel(type);
  const profileId = `defaults-profile-${type}`;
  const folderId = `defaults-folder-${type}`;

  const defaultProfile =
    current && qualityProfiles.some((entry) => entry.id === current.qualityProfileId)
      ? String(current.qualityProfileId)
      : "";
  const defaultFolder =
    current && rootFolders.some((entry) => entry.path === current.rootFolder)
      ? current.rootFolder
      : "";

  return (
    <form
      action={action}
      className="space-y-3 rounded-[calc(var(--radius)-0.25rem)] border border-border bg-surface p-4"
      data-request-defaults={type}
    >
      <input type="hidden" name="type" value={type} />
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold tracking-tight text-foreground">{name}</h3>
        {!current ? (
          <span className="text-xs text-muted">Not set yet</span>
        ) : null}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={profileId} className="text-xs">
            Quality profile
          </Label>
          <Select id={profileId} name="qualityProfileId" defaultValue={defaultProfile} required>
            <option value="" disabled>
              Choose a profile…
            </option>
            {qualityProfiles.map((profile) => (
              <option key={profile.id} value={String(profile.id)}>
                {profile.name}
              </option>
            ))}
          </Select>
        </div>

        <div className="space-y-1">
          <Label htmlFor={folderId} className="text-xs">
            Root folder
          </Label>
          <Select id={folderId} name="rootFolder" defaultValue={defaultFolder} required>
            <option value="" disabled>
              Choose a folder…
            </option>
            {rootFolders.map((folder) => (
              <option key={folder.path} value={folder.path}>
                {folder.path} ({folder.freeLabel})
              </option>
            ))}
          </Select>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <SaveDefaultsButton />
        {state ? (
          <p
            role={state.ok ? "status" : "alert"}
            className={`text-sm leading-relaxed ${state.ok ? "text-success" : "text-danger"}`}
          >
            {state.message}
          </p>
        ) : null}
      </div>
    </form>
  );
}
