import Link from "next/link";
import { ShelfSearch } from "./shelf-search";

export const metadata = { title: "Requester" };

/**
 * The shelf. Empty until the browse lane feeds it, so this page's job is to say
 * what it is and name the one action — not to describe what is not built yet.
 *
 * `key` on the search island is deliberate: the server's query is the source of
 * truth, so a new query remounts the island and its pending state cannot outlive
 * the navigation that produced it.
 */
export default async function ShelfPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { q } = await searchParams;
  const query = (q ?? "").trim();

  return (
    <main className="mx-auto w-full max-w-5xl px-4 pb-24 pt-20 sm:px-6 sm:pt-32">
      <div className="max-w-xl">
        <h1 className="text-balance text-[1.875rem] font-semibold leading-[1.15] tracking-[-0.02em] text-foreground sm:text-[2.5rem] sm:leading-[1.1]">
          What are we watching next?
        </h1>
        <p className="mt-3 max-w-[46ch] text-base leading-relaxed text-muted sm:max-w-[58ch]">
          Nothing requested yet — go find something.
        </p>

        <div className="mt-7 sm:mt-8">
          <ShelfSearch key={query} initialQuery={query} />
        </div>

        {query ? (
          <div className="mt-4 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
            <p className="text-muted">Nothing matches “{query}”.</p>
            <Link
              href="/"
              className="rounded font-medium text-foreground underline underline-offset-4 hover:text-accent"
            >
              Clear the search
            </Link>
          </div>
        ) : null}
      </div>
    </main>
  );
}