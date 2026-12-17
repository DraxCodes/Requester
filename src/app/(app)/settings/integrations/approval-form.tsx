"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ApprovalSettings } from "@/server/capacity/approval";
import { saveApproval, type SettingsState } from "../actions";

function SaveRow() {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" variant="outline" size="sm" disabled={pending}>
      {pending ? "Saving…" : "Save"}
    </Button>
  );
}

function Limits({
  legend,
  capName,
  capValue,
  percentName,
  percentValue,
}: {
  legend: string;
  capName: string;
  capValue: number;
  percentName: string;
  percentValue: number;
}) {
  return (
    <fieldset className="mt-4">
      <legend className="text-sm font-medium text-foreground">{legend}</legend>
      <div className="mt-2 flex flex-wrap items-end gap-3">
        <div>
          <Label htmlFor={capName}>Larger than</Label>
          <div className="mt-1 flex items-center gap-2">
            <Input
              id={capName}
              name={capName}
              type="number"
              inputMode="numeric"
              min={0}
              max={1000000}
              step={1}
              defaultValue={String(capValue)}
              className="w-28"
            />
            <span className="text-sm text-muted">GB</span>
          </div>
        </div>
        <div>
          <Label htmlFor={percentName}>Or more than</Label>
          <div className="mt-1 flex items-center gap-2">
            <Input
              id={percentName}
              name={percentName}
              type="number"
              inputMode="numeric"
              min={0}
              max={100}
              step={1}
              defaultValue={String(percentValue)}
              className="w-24"
            />
            <span className="text-sm text-muted">% of free space</span>
          </div>
        </div>
      </div>
    </fieldset>
  );
}

/**
 * What may reach arr without a person.
 *
 * Two triggers per media type and two switches. The copy keeps them apart: a
 * trigger is a fact about one ask and holds whatever the switches say, a switch
 * is a category the admin has decided about in advance. Film and series limits
 * are separate because they are different purchases — a 60 GB film is unusual, a
 * 60 GB season is a Tuesday — and both default to the roadmap's 20 GB / tenth of
 * free space.
 */
export function ApprovalForm({ settings }: { settings: ApprovalSettings }) {
  const [state, action] = useActionState<SettingsState, FormData>(saveApproval, null);

  return (
    <form action={action} className="mt-6 max-w-xl" data-approval-settings>
      <h3 className="text-sm font-semibold tracking-tight text-foreground">Requests that wait for you</h3>
      <p className="mt-1 max-w-[58ch] text-sm leading-relaxed text-muted">
        An ask over either limit stops and waits for an admin instead of going to arr. 0 turns a
        limit off for that kind. A limit holds whatever the switches below say.
      </p>

      <Limits
        legend="Films"
        capName="capGb"
        capValue={settings.capGb}
        percentName="percentOfFree"
        percentValue={settings.percentOfFree}
      />
      <Limits
        legend="Series"
        capName="tvCapGb"
        capValue={settings.tvCapGb}
        percentName="tvPercentOfFree"
        percentValue={settings.tvPercentOfFree}
      />

      <div className="mt-4 space-y-2">
        <label className="flex items-start gap-2 text-sm text-foreground">
          <input
            type="checkbox"
            name="autoMovie"
            defaultChecked={settings.autoMovie}
            className="mt-0.5 h-4 w-4 rounded border-border accent-[var(--accent)]"
          />
          <span>
            Films that trip neither limit go straight to Radarr.
            <span className="mt-0.5 block text-xs leading-relaxed text-muted">
              Off means every film waits for a decision.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm text-foreground">
          <input
            type="checkbox"
            name="autoTv"
            defaultChecked={settings.autoTv}
            className="mt-0.5 h-4 w-4 rounded border-border accent-[var(--accent)]"
          />
          <span>
            Series that trip neither limit go straight to Sonarr.
            <span className="mt-0.5 block text-xs leading-relaxed text-muted">
              Off by default: a series can only be sized when Sonarr knows its episodes.
            </span>
          </span>
        </label>
      </div>

      <div className="mt-4">
        <SaveRow />
      </div>

      {state ? (
        <p
          role={state.ok ? "status" : "alert"}
          className={`mt-2 max-w-[58ch] text-sm leading-relaxed ${state.ok ? "text-muted" : "text-danger"}`}
        >
          {state.message}
        </p>
      ) : null}
    </form>
  );
}