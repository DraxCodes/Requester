"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveStorageFloor, type SettingsState } from "../actions";

function SaveRow() {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" variant="outline" size="sm" disabled={pending}>
      {pending ? "Saving…" : "Save"}
    </Button>
  );
}

/**
 * The threshold a request must leave on the disk, in gigabytes.
 *
 * It is a number the admin owns rather than a rule the app invents: 20 GB is a
 * starting point generous enough for a 4K film and small enough that nobody
 * fills the array by accident, and 0 turns the warning off for a household that
 * would rather be asked nothing.
 */
export function StorageFloorForm({ floorGb }: { floorGb: number }) {
  const [state, action] = useActionState<SettingsState, FormData>(saveStorageFloor, null);

  return (
    <form action={action} className="mt-6 max-w-xl" data-storage-floor="">
      <Label htmlFor="storage-floor">Keep free</Label>
      <p className="mt-1 max-w-[58ch] text-sm leading-relaxed text-muted">
        A request that would leave less than this on the disk stops and asks first. Set it to 0 to
        stop asking.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Input
          id="storage-floor"
          name="floorGb"
          type="number"
          inputMode="numeric"
          min={0}
          max={1000000}
          step={1}
          defaultValue={String(floorGb)}
          className="w-28"
        />
        <span className="text-sm text-muted">GB</span>
        <SaveRow />
      </div>
      {state ? (
        <p
          role={state.ok ? "status" : "alert"}
          className={`mt-2 text-sm leading-relaxed ${state.ok ? "text-muted" : "text-danger"}`}
        >
          {state.message}
        </p>
      ) : null}
    </form>
  );
}