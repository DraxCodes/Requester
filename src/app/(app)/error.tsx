"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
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
  const router = useRouter();
  const [pending, startTransition] = useTransition();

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
        <div className="mt-7 flex flex-wrap items-center gap-3 sm:mt-8">
          <Button
            type="button"
            size="lg"
            disabled={pending}
            className="h-11 w-full sm:w-auto"
            onClick={() => {
              startTransition(() => {
                router.refresh();
                reset();
              });
            }}
          >
            {pending ? "Trying again…" : "Try again"}
          </Button>
          <Link
            href="/"
            className="inline-flex h-11 w-full items-center justify-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-5 text-base font-medium text-foreground hover:bg-elevated sm:w-auto"
          >
            Back to the shelf
          </Link>
        </div>
      </div>
    </main>
  );
}