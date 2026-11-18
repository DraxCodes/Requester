"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";

/**
 * The error state for everything beneath the app shell.
 *
 * Deliberately no stack trace and no error digest on screen: a family member
 * cannot act on either, and the container log already has them. The one thing
 * this screen must offer is the way back.
 */
export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="mx-auto w-full max-w-5xl px-4 pb-24 pt-20 sm:px-6 sm:pt-32">
      <div className="max-w-xl">
        <h1 className="text-[1.875rem] font-semibold leading-[1.15] tracking-[-0.02em] text-foreground sm:text-[2.5rem] sm:leading-[1.1]">
          That did not load.
        </h1>
        <p className="mt-3 max-w-[46ch] text-base leading-relaxed text-muted sm:max-w-[58ch]">
          Something went wrong on this screen. Try again — if it keeps happening, the
          container log will say why.
        </p>
        <div className="mt-7 sm:mt-8">
          <Button type="button" size="lg" className="h-11 w-full sm:w-auto" onClick={() => reset()}>
            Try again
          </Button>
        </div>
      </div>
    </main>
  );
}