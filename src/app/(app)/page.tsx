import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const metadata = { title: "Requester" };

export default async function ShelfPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  const query = (q ?? "").trim();

  return (
    <main className="mx-auto flex min-h-[calc(100dvh-4rem)] w-full max-w-5xl flex-col justify-center px-6 py-12">
      <div className="max-w-2xl">
        <h1 className="text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
          What are we watching next?
        </h1>
        <p className="mt-3 text-base leading-relaxed text-muted">
          Nothing requested yet — go find something.
        </p>

        <form action="/" method="get" className="mt-8 flex flex-col gap-2 sm:flex-row">
          <label htmlFor="q" className="sr-only">
            Search films and shows
          </label>
          <Input
            id="q"
            name="q"
            type="search"
            defaultValue={query}
            placeholder="Search films and shows"
            autoComplete="off"
            className="h-11 sm:flex-1"
          />
          <Button type="submit" size="lg">
            Search
          </Button>
        </form>

        {query ? (
          <p className="mt-4 text-sm text-muted">
            Results for “{query}” arrive with the browse milestone. This page is the shelf they land on.
          </p>
        ) : (
          <p className="mt-4 text-sm text-muted">
            Browsing, upcoming releases and requests arrive in the next milestones.
          </p>
        )}
      </div>
    </main>
  );
}