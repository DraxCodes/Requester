"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";
import { refreshVault, type VaultRefreshState } from "./actions";

/**
 * The vault's one control.
 *
 * The action revalidates the page, so the server-rendered snapshot is the
 * answer; the returned sentence is only the explanation of what happened.
 */
function RefreshButton({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" variant="outline" size="sm" disabled={disabled || pending}>
      {pending ? "Refreshing…" : "Refresh"}
    </Button>
  );
}

export function VaultRefresh({
  disabled = false,
  caption,
}: {
  disabled?: boolean;
  caption?: React.ReactNode;
}) {
  const [state, action] = useActionState<VaultRefreshState, FormData>(refreshVault, null);

  return (
    <form action={action} className={caption ? undefined : "mt-4"}>
      {caption ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {caption}
          <RefreshButton disabled={disabled} />
        </div>
      ) : (
        <RefreshButton disabled={disabled} />
      )}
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