"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { filterHref, type BrowseFilter } from "@/lib/browse-filter";
import type { GenreSort } from "@/lib/genres";

/**
 * The browse page's catalogue search control.
 *
 * Keeps a real GET form for no-JS resilience while adding a pending state and
 * controlled value so clearing search updates the field immediately and
 * submitting an empty box on a genre or seasonal page does not silently drop
 * active filters.
 */
export function BrowseSearch({
  initialQuery,
  filter,
  genre,
  sort,
  season,
}: {
  initialQuery: string;
  filter: BrowseFilter;
  genre: string | null;
  sort: GenreSort;
  season: string | null;
}) {
  const router = useRouter();
  const [value, setValue] = useState(initialQuery);
  const [pending, startTransition] = useTransition();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const next = value.trim();
    if (!next) {
      // Submitting an empty box while already browsing (no active search) keeps
      // the current genre/season/type filters intact instead of dropping them.
      if (!initialQuery) return;
      const clearedHref = filterHref({ path: "/browse", filter, genre, sort, season });
      startTransition(() => router.push(clearedHref));
      return;
    }

    if (next === initialQuery) return;
    startTransition(() => router.push(`/browse?q=${encodeURIComponent(next)}`));
  }

  return (
    <form
      action="/browse"
      method="get"
      role="search"
      onSubmit={handleSubmit}
      className="mt-7 flex max-w-2xl flex-col gap-2 sm:mt-8 sm:flex-row"
    >
      <label htmlFor="q" className="sr-only">
        Search films and shows
      </label>
      <Input
        key={initialQuery}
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
