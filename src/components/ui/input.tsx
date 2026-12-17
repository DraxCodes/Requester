import type * as React from "react";
import { cn } from "@/lib/utils";

export function Input({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "h-10 w-full rounded-[calc(var(--radius)-0.25rem)] border border-border bg-elevated px-3 text-base text-foreground placeholder:text-muted sm:text-sm",
        // Hover and focus both show on the border, so the field is never inert
        // under the pointer and focus survives pointer-origin heuristics.
        "hover:border-muted focus:border-accent",
        "disabled:cursor-not-allowed disabled:opacity-60",
        className,
      )}
      {...props}
    />
  );
}