import type * as React from "react";
import { cn } from "@/lib/utils";

export function Select({ className, ...props }: React.ComponentProps<"select">) {
  return (
    <select
      className={cn(
        "h-10 w-full rounded-[calc(var(--radius)-0.25rem)] border border-border bg-elevated px-3 text-sm text-foreground",
        "hover:border-muted focus:border-accent",
        "disabled:cursor-not-allowed disabled:opacity-60",
        className,
      )}
      {...props}
    />
  );
}