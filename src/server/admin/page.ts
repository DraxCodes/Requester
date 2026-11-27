/**
 * Page arithmetic for the admin lists.
 *
 * The URL is the only state: `?page=N` is parsed here, clamped to the rows that
 * exist, and turned into the offset a SQL `LIMIT` needs. A bad or out-of-range
 * value is page one or the last page, never an error and never an empty page a
 * person has to guess their way out of.
 */

export type PageState = {
  page: number;
  pageCount: number;
  pageSize: number;
  total: number;
  offset: number;
  /** 1-based first row on this page, 0 when there are no rows. */
  from: number;
  /** 1-based last row on this page, 0 when there are no rows. */
  to: number;
};

export const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 100;

function positiveInteger(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 1 ? value : null;
  }
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!/^\d+$/.test(text)) return null;
  const number = Number.parseInt(text, 10);
  return Number.isSafeInteger(number) && number >= 1 ? number : null;
}

export function parsePage(
  raw: string | string[] | undefined,
  total: number,
  pageSize: number = DEFAULT_PAGE_SIZE,
): PageState {
  const size = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, Number.isFinite(pageSize) ? Math.floor(pageSize) : DEFAULT_PAGE_SIZE),
  );
  const rows = Math.max(0, Math.floor(total));
  const pageCount = rows === 0 ? 1 : Math.ceil(rows / size);

  // `raw` arrives from `searchParams` as a string, or an array when the query
  // repeats the key. Only the first value can name a page.
  const requested = positiveInteger(Array.isArray(raw) ? raw[0] : raw) ?? 1;
  const page = Math.min(requested, pageCount);
  const offset = (page - 1) * size;

  return {
    page,
    pageCount,
    pageSize: size,
    total: rows,
    offset,
    from: rows === 0 ? 0 : offset + 1,
    to: Math.min(offset + size, rows),
  };
}