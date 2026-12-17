"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { filterHref, type BrowseFilter } from "@/lib/browse-filter";

/**
 * The shelf's search control.
 *
 * Still a real GET form (`action` and `method` are set), so it works with
 * JavaScript unavailable; the client adds a transition pending state and
 * swallows a second submit while one navigation is in flight.
 *
 * The pending label keeps the accent background at full opacity on purpose: a
 * half-faded primary action reads as broken rather than busy at 375.
 */
export function ShelfSearch({ initialQuery, filter }: { initialQuery: string; filter: BrowseFilter }) {
  const router = useRouter();
  const [value, setValue] = useState(initialQuery);
  const [pending, startTransition] = useTransition();

  // The filter is part of the page, so a search keeps it: "series, no search"
  // and "series, searching dune" are both pages, and typing in the field must
  // not silently drop back to All.
  const hrefFor = (query: string) => filterHref({ path: "/", filter, q: query });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const next = value.trim();
    // Same query, same URL: there is no navigation to wait for, so do not
    // pretend there is one.
    if (hrefFor(next) === hrefFor(initialQuery)) return;

    startTransition(() => {
      router.push(hrefFor(next));
    });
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
        Filter these lists
      </label>
      {/* A GET form replaces its action's query string with the fields it
          submits, so the filter travels as a field rather than in the action:
          without this, searching under Films quietly answered in All. The client
          path above does the same thing in one href. */}
      {filter === "all" ? null : <input type="hidden" name="type" value={filter} />}
      <Input
        id="q"
        name="q"
        type="search"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder="Filter these lists"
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