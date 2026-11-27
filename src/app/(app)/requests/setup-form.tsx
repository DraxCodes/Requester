"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { integrationLabel, type IntegrationType } from "@/lib/integration";
import { saveRequestDefaults, type SetupState } from "./actions";

/**
 * The admin's one setup step.
 *
 * Two selects and a save, per configured app: the profile says what quality a
 * request is allowed to chase and the folder says where it lands. Nothing is
 * guessed — the first profile on this project's Radarr is literally `Any`, which
 * is not what anybody means — so the form starts on whatever the admin saved
 * before, and on "Choose a profile" when they have not saved anything.
 *
 * The option lists arrive as props because they were read on the server; this
 * component never builds an arr URL.
 */

export type SetupOption = { id: number; name: string };
export type FolderOption = { path: string; freeSpace: number };

export type SetupRow = {
  type: IntegrationType;
  qualityProfiles: SetupOption[];
  rootFolders: FolderOption[];
  current: { qualityProfileId: number; rootFolder: string } | null;
  /** A read of arr failed; the sentence is already written on the server. */
  failure: string | null;
};

const initial: SetupState = null;

function gigabytes(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  if (gb >= 100) return `${Math.round(gb)} GB`;
  return `${gb.toFixed(1)} GB`;
}

function SetupCard({ row }: { row: SetupRow }) {
  const [state, action, pending] = useActionState(saveRequestDefaults, initial);
  const name = integrationLabel(row.type);

  const profileKnown =
    row.current !== null && row.qualityProfiles.some((profile) => profile.id === row.current?.qualityProfileId);
  const folderKnown =
    row.current !== null && row.rootFolders.some((folder) => folder.path === row.current?.rootFolder);

  return (
    <Card>
      <h3 className="text-base font-semibold tracking-tight text-foreground">{name}</h3>

      {row.failure ? (
        <p className="mt-2 text-sm leading-relaxed text-muted">{row.failure}</p>
      ) : row.qualityProfiles.length === 0 || row.rootFolders.length === 0 ? (
        <p className="mt-2 text-sm leading-relaxed text-muted">
          {name} has no {row.qualityProfiles.length === 0 ? "quality profiles" : "root folders"} to choose
          from. Add one in {name} itself, then reload this page.
        </p>
      ) : (
        <form action={action} className="mt-4 space-y-4">
          <input type="hidden" name="type" value={row.type} />

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor={`${row.type}-profile`}>Quality profile</Label>
              <Select
                id={`${row.type}-profile`}
                name="qualityProfileId"
                defaultValue={profileKnown ? String(row.current?.qualityProfileId) : ""}
              >
                <option value="" disabled>
                  Choose a profile
                </option>
                {row.qualityProfiles.map((profile) => (
                  <option key={profile.id} value={String(profile.id)}>
                    {profile.name}
                  </option>
                ))}
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor={`${row.type}-folder`}>Folder</Label>
              <Select
                id={`${row.type}-folder`}
                name="rootFolder"
                defaultValue={folderKnown ? (row.current?.rootFolder ?? "") : ""}
              >
                <option value="" disabled>
                  Choose a folder
                </option>
                {row.rootFolders.map((folder) => (
                  <option key={folder.path} value={folder.path}>
                    {folder.path} · {gigabytes(folder.freeSpace)} free
                  </option>
                ))}
              </Select>
            </div>
          </div>

          {state ? (
            <p
              role={state.ok ? "status" : "alert"}
              className={`text-sm leading-relaxed ${state.ok ? "text-success" : "text-danger"}`}
            >
              {state.message}
            </p>
          ) : null}

          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : `Save ${name} defaults`}
          </Button>
        </form>
      )}
    </Card>
  );
}

export function RequestSetup({ rows }: { rows: SetupRow[] }) {
  if (rows.length === 0) {
    return (
      <p className="mt-2 text-sm leading-relaxed text-muted">
        Add Radarr or Sonarr in Integrations, and the pair to request with will be chosen here.
      </p>
    );
  }

  return (
    <div className="mt-4 space-y-4">
      {rows.map((row) => (
        <SetupCard key={row.type} row={row} />
      ))}
    </div>
  );
}