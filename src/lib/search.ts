/**
 * The words a person actually typed, and the two ways TMDB might still find it.
 *
 * The shelf's own promise is "a title someone half-remembers": a strict
 * catalogue search fails that promise on the most ordinary mistakes — a leading
 * article that TMDB's index does not carry, or punctuation in a subtitle. These
 * variants are tried in order and the first one with results wins, so a good
 * query costs exactly one request and a bad one costs at most three.
 *
 * Deliberately not fuzzy: transposition and typo tolerance belong to an index
 * that can do them (or an embedding model). Adding a "close enough" guess here
 * would surface the wrong film with confidence, which is worse than no result on
 * a page whose whole point is choosing something to watch.
 */

const LEADING_ARTICLE = /^(the|a|an)\s+/i;
const PUNCTUATION = /[^\p{L}\p{N}\s']+/gu;

function tidy(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function relaxQuery(query: string): string {
  const trimmed = tidy(query);
  if (!trimmed) return "";

  // One pass of each: "The Dune: Part Two" → "Dune Part Two".
  const noArticle = trimmed.replace(LEADING_ARTICLE, "");
  const noPunctuation = noArticle.replace(PUNCTUATION, " ");
  return tidy(noPunctuation);
}

/** Unique, non-empty, original first. */
export function searchVariants(query: string): string[] {
  const original = tidy(query);
  if (!original) return [];

  const relaxed = relaxQuery(original);
  const variants = [original];
  if (relaxed && relaxed.toLowerCase() !== original.toLowerCase()) variants.push(relaxed);

  return variants;
}