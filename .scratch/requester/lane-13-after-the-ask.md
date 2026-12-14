# Lane 13 — After the ask (Phase 5)

Two slices this session. The other two Phase 5 items — issue reporting and collections
request-all — are planned here and built later; nothing in this lane's shape blocks them.

| Slice | Item | Effort | State |
| --- | --- | --- | --- |
| 13a | The "Just added" rail | S | this session |
| 13b | The calendar page | L | this session |
| 13c | Issue reporting | L | next session (shape decided below) |
| 13d | Collections request-all | M | next session (shape decided below) |

The council was waived by the user for this lane. Each decision below names the option
that was taken and the one that lost, with the reason — the same record the council would
have produced, minus the divergence step.

---

## 13a — The "Just added" rail

**What it is.** The home shelf gains one rail above TMDB's lists: the newest titles the
household already owns, newest first. Phase 5's argument is that the app currently has no
reason to be opened when nobody is asking for anything, and "what arrived" is that reason.

### D1 — Where "added" comes from: the media server's own `addedAt`

`library_item.added_at` already holds Plex's `addedAt`, refreshed by the existing sync, and
`recentlyAdded(limit)` already reads it for the vault's own list. The rail reuses both.

- **Taken:** Plex `addedAt` from the vault's table.
- **Not taken:** arr's `/api/v3/history` "grabbed" events. It answers when a download was
  grabbed, not when the file became watchable, it says nothing about titles that were already
  there, and it exists on two apps while the rail needs one answer.
- **Not taken:** a filesystem mtime sweep. The capacity lane already settled this argument:
  no host probing, and the server that holds the file is the one that knows.

### D2 — Where the poster comes from: the metadata cache, hydrated after the response

A recent addition is a Plex row, and a Plex row carries a title, a year and an added date —
not a poster. Posters live in the TMDB cache, which is filled by browsing.

- **Taken:** render from the cache; for titles the cache has never seen, render the card
  without a poster (the existing initial-letter placeholder) and hydrate at most six of them
  in `after()`, so the next visit has posters. `getTitleDetail` writes through the same cache
  a browse would, and it answers `unconfigured` without a request when there is no key.
- **Not taken:** awaiting TMDB before render. Twelve detail calls on the critical path for a
  rail nobody asked for is exactly the wait the shelf's "three rails in the first paint"
  promise rules out.

### D3 — Where it sits: first, above the lists

- **Taken:** first rail. "What arrived for us" is the reason to open the page; "trending this
  week" is what you read when nothing arrived.
- **Not taken:** last rail, under TMDB's three. The rail is short and often the whole reason
  for the visit; below three rails it is below the fold at every width.

### D4 — Whether the filter and the search touch it

- **Taken:** both. The type filter narrows it to films or series, and an active search narrows
  it by title, exactly as it narrows the TMDB rails. The alternative makes the page lie: a rail
  that ignored the query would still be showing titles under "Nothing matches".
- **Not taken:** exempting the rail because it is "not a discovery list". The shelf's promise is
  that everything on it answers the question you just asked it.

### D5 — When it is absent

- **Taken:** every empty case leaves the page — no media server saved, a filter that admits
  nothing, a search that does not reach it, or a server that has reported no added dates at all.
  This is the rule the TMDB rails already follow: an empty list leaves rather than standing there
  apologising. The state is not lost, either — the vault's own "Recently added" section says
  "Plex didn't report when these titles were added", which is where an admin would look.
- **Not taken:** a heading and a sentence on a shelf with nothing on it. Three separate
  "connect something" panels is the failure mode the old empty state was fixed for.

**Acceptance.** `tests/recent-rail.test.ts`: newest first, one row per title across two
servers, `addedAt` null skipped, the type filter honoured, the cache fills poster and year, and
hydration writes nothing without a TMDB key. `tests/shelf-rail-page.test.ts`: the rail draws
first with a real seeded row, disappears without a server, disappears when the filter or the
search empties it. Then the floor (`npm run verify`) and both containers.

---

## 13b — The calendar page

**What it is.** `/calendar`, a real page rather than a rail: what airs this week and next,
filtered to what the household asked for, with the owner's own state on each row. Sonarr's
`/api/v3/calendar` is already parsed in `arr/library.ts` for the vault; TMDB `air_date` is in
the cache for titles that Sonarr does not track.

### D6 — Entry point

- **Taken:** a link on `/requests` ("What's airing") plus a route, and no header item.
- **Not taken:** a header link. The header is measured at 375: adding `Browse` there once took
  the account name to 22px, and `Requests` itself lives inside the account menu for the same
  reason. A fourth header item re-opens a width problem that was already paid for.

### D7 — Range and view state

- **Taken:** the URL. `?view=week|month&date=YYYY-MM-DD`, server-rendered, no client state —
  the same discipline the shelf's filter and search follow, so a week is linkable and the back
  button works.
- **Not taken:** a client component that pages between weeks in memory. It is less code and it
  cannot be shared, bookmarked or captured.

### D8 — Where the rows come from, and what "filtered to the household" means

- **Taken:** the union of two reads, in this order: Sonarr's calendar (tracked series, the
  household's own), then TMDB `air_date` for series that have a `request` row but no Sonarr
  entry — the ask that has not been tracked yet. A title in both appears once, from Sonarr.
- **Not taken:** showing everything Sonarr tracks. The vault already answers "what do I own";
  the calendar answers "what is coming that we asked for", which is the smaller, more useful
  list and the only one that stays readable in month view.

### D9 — Cost

- **Taken:** the calendar read is cached with the arr cache's TTL and read per range, so a week
  or a month costs one Sonarr call per TTL window, and never blocks a render — a stale answer
  is served with the sentence that says it is stale.
- **Not taken:** a new background sweep. The app's first background job is Phase 7's watchlist
  sync, and it should stay the first.

**Acceptance.** `tests/calendar.test.ts` over the seam (range maths, dedupe with Sonarr
winning, untracked-requested rows, stale state), a render test for the page in both views, the
floor, and both containers.

---

## 13c — Issue reporting (next session, shape only)

`issue` and `issue_comment` tables, migration `0010`, `EXPECTED_MIGRATION_COUNT` 11. A report
is one row against `(mediaType, tmdbId)` plus optional season/episode, a reason from a fixed
list ("no audio", "wrong episode", "won't play", "other"), and an optional note. Admin queue
open/resolved on `/requests` beside the approval queue — one page where an admin's decisions
live. The reporter sees the state on the title page. Open question for next session: whether a
resolved issue keeps its thread (comment) or closes flat.

## 13d — Collections request-all (next session, shape only)

TMDB `belongs_to_collection` is not in the metadata layer at all, so this starts there: the
detail payload gains a collection id and name, cached with the title. Request-all posts the
estimated total before the ask is accepted and routes the whole run through the Phase 4 gate
one film at a time or as one approval — decide then, with the sizes in hand.
