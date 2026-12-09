"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";
import { createQualityPresets, type PresetsState } from "../actions";

function AddPresets({ label }: { label: string }) {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" variant="outline" size="sm" disabled={pending}>
      {pending ? "Adding…" : label}
    </Button>
  );
}

/**
 * One app's "add the presets" control.
 *
 * The button does nothing but ask the server, which is where the decision about
 * what already exists lives — a client that greyed itself out after the first
 * tap would be guessing at a fact only arr has.
 */
export function PresetsForm({ type, label }: { type: "radarr" | "sonarr"; label: string }) {
  const [state, action] = useActionState<PresetsState, FormData>(createQualityPresets, null);

  return (
    <form action={action} className="flex flex-wrap items-center gap-3" data-quality-presets={type}>
      <input type="hidden" name="type" value={type} />
      <AddPresets label={`Add the presets to ${label}`} />
      {state ? (
        <p
          role={state.ok ? "status" : "alert"}
          className={`max-w-[52ch] text-sm leading-relaxed ${state.ok ? "text-muted" : "text-danger"}`}
        >
          {state.message}
        </p>
      ) : null}
    </form>
  );
}