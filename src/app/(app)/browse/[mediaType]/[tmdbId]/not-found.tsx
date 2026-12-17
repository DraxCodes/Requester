import Link from "next/link";

/**
 * The detail route's own 404.
 *
 * A segment-level not-found keeps a bad `mediaType`, a non-numeric id and a
 * title TMDB has never heard of on the same styled screen under `/browse`,
 * rather than the framework's bare page. It is inside the lane's directory, so
 * the lane owns it.
 */
export default function TitleNotFound() {
  return (
    <main className="mx-auto w-full max-w-2xl px-4 pb-24 pt-20 sm:px-6 sm:pt-32">
      <h1 className="text-[1.75rem] font-semibold leading-[1.15] tracking-[-0.02em] text-foreground sm:text-[2.25rem]">
        We can’t find that title
      </h1>
      <p className="mt-3 max-w-[46ch] text-base leading-relaxed text-muted">
        It may have been removed from TMDB, or the link is wrong.
      </p>
      <Link
        href="/browse"
        className="mt-6 inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
      >
        Back to browse
      </Link>
    </main>
  );
}