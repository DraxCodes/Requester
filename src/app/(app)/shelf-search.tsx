"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * The shelf's search control.
 *
 * Still a real GET form (`action` and `method` are set), so it works with
 * JavaScript unavailable; the client adds the pending state and swallows a
 * second submit while one navigation is in flight.
 *
 * The pending label keeps the accent background at full opacity on purpose: a
 * half-faded primary action reads as broken rather than busy at 375.
 */
export function ShelfSearch({ initialQuery }: { initialQuery: string }) {
  const router = useRouter();
  const [value, setValue] = useState(initialQuery);
  const [pending, setPending] = useState(false);

  const hrefFor = (query: string) => (query ? `/?q=${encodeURIComponent(query)}` : "/");

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const next = value.trim();
    // Same query, same URL: there is no navigation to wait for, so do not
    // pretend there is one.
    if (hrefFor(next) === hrefFor(initialQuery)) return;

    setPending(true);
    router.replace(hrefFor(next));
  }

  return (
    <form
      action="/"
      method="get"
      role="search"
      onSubmit={handleSubmit}
      className="flex flex-col gap-2 sm:flex-row"
    >
      <label htmlFor="q" className="sr-only">
        Search films and shows
      </label>
      <Input
        id="q"
        name="q"
        type="search"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder="Search films and shows"
        autoComplete="off"
        aria-busy={pending || undefined}
        className="h-11 sm:flex-1"
      />
      <Button
        type="submit"
        size="lg"
        disabled={pending}
        className="h-11 w-full disabled:opacity-100 sm:w-auto"
      >
        {pending ? "Searching…" : "Search"}
      </Button>
    </form>
  );
}