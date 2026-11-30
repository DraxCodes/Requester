import Link from "next/link";

/**
 * The page for a URL this app does not have.
 *
 * Next's default is a bare "404 | This page could not be found." on white,
 * which is the one screen in the product that is not the product. This keeps
 * the same voice as the not-found a bad TMDB id gets, and gives the only
 * useful next step rather than a dead end.
 */
export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col justify-center px-4 py-16 sm:px-6">
      <p className="text-xs font-medium uppercase tracking-[0.14em] text-muted">404</p>
      <h1 className="mt-3 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
        There is nothing at this address.
      </h1>
      <p className="mt-2 max-w-[52ch] text-sm leading-relaxed text-muted">
        The link may be mistyped, or the page may have moved. The shelf is still where it was.
      </p>
      <Link
        href="/"
        className="mt-6 inline-flex h-10 w-fit items-center justify-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-4 text-sm font-medium text-foreground hover:bg-elevated"
      >
        Back to the shelf
      </Link>
    </main>
  );
}