/**
 * How the requests list is cut, as the URL spells it.
 *
 * The list is the one screen that grows without bound, and the household asks
 * it three questions: what is still coming, what can we watch tonight, and what
 * did I ask for. Each is a view rather than a second page, so a link somebody
 * sends keeps the cut it was sent with.
 *
 * Pure and dependency-free: the server page and its tests both read it, and the
 * page must not import a server module just to spell a heading.
 */

export type RequestView = "all" | "waiting" | "ready" | "mine";
export type RequestSort = "newest" | "oldest" | "status";

/** In the order they are drawn: the widest cut first. */
export const REQUEST_VIEWS: readonly RequestView[] = ["all", "waiting", "ready", "mine"];

export const VIEW_LABEL: Record<RequestView, string> = {
  all: "All",
  waiting: "Still coming",
  ready: "Ready",
  mine: "Mine",
};

export const VIEW_EMPTY: Record<RequestView, string> = {
  all: "Nothing has been asked for yet.",
  waiting: "Nothing is on its way right now.",
  ready: "Nothing has arrived yet. The first one to land will show up here.",
  mine: "You haven’t asked for anything yet.",
};

export const REQUEST_SORTS: readonly RequestSort[] = ["newest", "oldest", "status"];

export const SORT_LABEL: Record<RequestSort, string> = {
  newest: "Newest first",
  oldest: "Oldest first",
  status: "Needs attention first",
};

/** An unknown or absent value is the widest cut, never an error. */
export function parseView(raw: string | undefined | null): RequestView {
  return raw === "waiting" || raw === "ready" || raw === "mine" ? raw : "all";
}

export function parseSort(raw: string | undefined | null): RequestSort {
  return raw === "oldest" || raw === "status" ? raw : "newest";
}

type Filterable = {
  status: string;
  requestedBy: string | null;
  requestedById?: string | null;
};

/**
 * `mine` matches by user ID when `requestedById` is carried on the item,
 * falling back to first-name equality only for callers that omit `requestedById`.
 */
export function matchesView(item: Filterable, view: RequestView, me: string | null): boolean {
  switch (view) {
    case "all":
      return true;
    case "waiting":
      return (
        item.status === "pending" ||
        item.status === "requested" ||
        item.status === "downloading" ||
        item.status === "inArr"
      );
    case "ready":
      return item.status === "ready";
    case "mine":
      if (me === null) return false;
      if (item.requestedById !== undefined) {
        return item.requestedById !== null && item.requestedById === me;
      }
      return item.requestedBy !== null && item.requestedBy === me;
  }
}

/**
 * Actionable first, finished last: a failure is the one word that wants a
 * person, and a withdrawn row is the one nobody needs to see at the top.
 */
const STATUS_ORDER: Record<string, number> = {
  failed: 0,
  pending: 1,
  downloading: 2,
  requested: 3,
  inArr: 4,
  ready: 5,
  declined: 6,
  cancelled: 7,
  none: 8,
};

type Sortable = {
  status: string;
  createdAt: Date;
  title: string | null;
};

export function sortRequests<T extends Sortable>(items: readonly T[], sort: RequestSort): T[] {
  const copy = [...items];
  if (sort === "oldest") {
    return copy.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }
  if (sort === "status") {
    return copy.sort((a, b) => {
      const rank = (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9);
      // Within a word, the thing asked for longest ago is the one waiting on you.
      return rank !== 0 ? rank : a.createdAt.getTime() - b.createdAt.getTime();
    });
  }
  return copy.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

/** The link for one cut, keeping the other half of the state. */
export function requestsHref({ view, sort }: { view: RequestView; sort: RequestSort }): string {
  const params = new URLSearchParams();
  if (view !== "all") params.set("view", view);
  if (sort !== "newest") params.set("sort", sort);
  const query = params.toString();
  return query ? `/requests?${query}` : "/requests";
}