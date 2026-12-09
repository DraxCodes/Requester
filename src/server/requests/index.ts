import { eq } from "drizzle-orm";
import { user } from "@/server/db/schema";
import { getDb } from "@/server/db";
import type { SessionUser } from "@/server/auth/session";
import type { LibrarySource, OwnedTitle } from "@/server/library";
import { ensurePlexFresh, ownedTitle } from "@/server/library";
import { loadEnv } from "@/server/env";
import { notifyReady, readNotifyTarget } from "@/server/notify";
import { readCachedTitle, type MediaType, type ShelfTitle } from "@/server/metadata";
import type { RequestFailure, RequestStateView, RequestWarning, RequestWord } from "@/lib/request-copy";
import { integrationFor } from "@/lib/request-copy";
import { episodesForScope, readAskFacts, warningFromFacts } from "@/server/capacity";
import { decideAsk, readApprovalPolicy } from "@/server/capacity/approval";
import {
  addTitle,
  lookupTitle,
  probeTitle,
  deriveStatus,
  readArrSnapshot,
  readTitleStatus,
  removeTitle,
  resolveDefaults,
  setupBlock,
  STATUS_TTL_MS,
  storedDefaults,
  type ArrDeps,
  type DownloadProgress,
} from "@/server/arr";
import { listRequestRows, readRequest, recordApproval, recordDecision, recordPending, recordRequest, recordStatus, type RequestRow } from "./store";

/**
 * The requests seam.
 *
 * `getRequestState` and `listRequests` never open a socket — a page render must
 * not wait on arr, which is the whole reason the row exists. `createRequest` is
 * the only path that writes, and it is reachable only through the one route.
 */

export type RequestState = {
  /** `none` is the absence of a row: nothing has been asked for this title. */
  status: RequestWord | "none";
  checkedAt: Date | null;
  /** The last read of arr failed. The word is the last one arr proved. */
  stale: boolean;
  /** Why the last attempt failed, as an id the copy module turns into a sentence. */
  failure: RequestFailure | null;
  /** Why a request cannot be honoured right now — decided from SQLite, never a socket. */
  blocked: "unconfigured" | "unset" | null;
  /** Media servers that hold the title. Empty when nothing local owns it. */
  sources: LibrarySource[];
  /**
   * How far the download has got, when arr is fetching it right now.
   *
   * Not stored: it is read from the queue on the same call that derives the
   * word, and it is null the moment the queue row is gone. A percentage written
   * to SQLite would outlive the download that produced it.
   */
  progress: DownloadProgress | null;
  /** The seasons asked for, or null when the whole series was asked for. */
  seasons: number[] | null;
  /**
   * The ask stopped short of arr because the disk would go under the floor.
   *
   * It is a refusal, not a failure: nothing was written, no sentence about a
   * broken app is true, and the next POST either confirms the ask or names a
   * cheaper profile.
   */
  warning: RequestWarning | null;
};

export type RequestListItem = RequestState & {
  id: string;
  mediaType: MediaType;
  tmdbId: number;
  title: string | null;
  year: number | null;
  posterPath: string | null;
  /** From lane 1's cache, so a retry from this page can still match the series exactly. */
  tvdbId: number | null;
  requestedBy: string | null;
  /** `asked` for a tap, `arr` for a title the probe found already tracked. */
  origin: "asked" | "arr";
  /** What the ask would cost, when it was held for a decision. */
  estimatedBytes: number | null;
  createdAt: Date;
};

/**
 * The word a stored row shows.
 *
 * The database's four statuses describe the last read of arr. `inArr` is a
 * view-level word: a discovered title that arr tracks but is not fetching has
 * no honest "On its way", because nobody asked this app to fetch it.
 */
function shownStatus(row: RequestRow): RequestWord {
  return row.origin === "arr" && row.status === "requested" ? "inArr" : row.status;
}

function stateFor(
  row: RequestRow | null,
  blocked: "unconfigured" | "unset" | null,
  sources: LibrarySource[] = [],
  progress: DownloadProgress | null = null,
  warning: RequestWarning | null = null,
): RequestState {
  if (!row) {
    return {
      status: "none",
      checkedAt: null,
      stale: false,
      failure: null,
      blocked,
      sources,
      progress,
      seasons: null,
      warning,
    };
  }
  return {
    status: shownStatus(row),
    checkedAt: row.statusCheckedAt,
    stale: row.statusStale,
    failure: (row.lastError as RequestFailure | null) ?? null,
    blocked: null,
    sources,
    progress,
    seasons: parseSeasonScope(row.seasonScope),
    warning,
  };
}

/**
 * The stored scope, as numbers. A malformed column is "the whole series" rather
 * than a crash: a wrong sub-line is a smaller defect than a request page that
 * will not render.
 */
function parseSeasonScope(raw: string | null): number[] | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const seasons = parsed.filter((entry): entry is number => typeof entry === "number" && Number.isInteger(entry));
    return seasons.length > 0 ? seasons : null;
  } catch {
    return null;
  }
}

/**
 * A title a media server already holds.
 *
 * It is `ready`, not `requested`: the library row records ownership, not
 * intent, and it can disappear from Plex without anyone having asked for
 * anything. `checkedAt` is the sync that saw it, so the chip can date the claim
 * without a socket.
 */
function ownedState(owned: OwnedTitle): RequestState {
  return {
    status: "ready",
    checkedAt: owned.lastSeenAt,
    stale: false,
    failure: null,
    blocked: null,
    sources: owned.sources,
    progress: null,
    // The media server holds the title, not a request: nobody asked for a season.
    seasons: null,
    warning: null,
  };
}

/** SQLite only. Safe to call while a server component renders. */
export function getRequestState(mediaType: MediaType, tmdbId: number): RequestState {
  // Ownership is a stronger fact than a request row, and it works when arr is
  // not configured at all: the title is watchable because it is already here.
  const owned = ownedTitle(mediaType, tmdbId);
  if (owned) return ownedState(owned);

  const row = readRequest(mediaType, tmdbId);
  return stateFor(row, row ? null : setupBlock(mediaType));
}

/**
 * Has the app ever seen this title?
 *
 * The route's guard: a cached browse row or a request row, and nothing else. It
 * is deliberately not "does arr know it" — that would be a socket opened on a
 * number a caller chose.
 */
export function hasSeenTitle(mediaType: MediaType, tmdbId: number): boolean {
  return readCachedTitle(mediaType, tmdbId) !== null || readRequest(mediaType, tmdbId) !== null;
}

/**
 * Ask arr again, unless the last answer is younger than the TTL.
 *
 * The TTL lives here, on the server, and not on the client: a browser that loops
 * this endpoint hits SQLite and gets the same word, and arr is asked at most once
 * per minute per title no matter how many people or tabs are looking. The attempt
 * time is stamped on failure too, which is what stops a dead arr being retried on
 * every render.
 */
export async function refreshRequest(
  { mediaType, tmdbId }: { mediaType: MediaType; tmdbId: number },
  deps: ArrDeps = {},
): Promise<RequestState> {
  const owned = ownedTitle(mediaType, tmdbId);
  if (owned) return ownedState(owned);

  const row = readRequest(mediaType, tmdbId);
  if (!row) return stateFor(null, setupBlock(mediaType));

  const last = row.statusCheckedAt?.getTime() ?? 0;
  const now = deps.now?.() ?? Date.now();
  if (row.arrId === null || now - last < STATUS_TTL_MS) {
    return stateFor(row, null);
  }

  const result = await readTitleStatus({ mediaType, arrId: row.arrId }, deps);
  if (result.ok) {
    if (result.status === "ready" && row.status !== "ready") await announceReady({ mediaType, tmdbId });
    recordStatus({ id: row.id, status: result.status, checkedAt: new Date(now), stale: false, lastError: null });
  } else {
    recordStatus({ id: row.id, checkedAt: new Date(now), stale: true, lastError: result.failure });
  }

  // Progress rides on this answer and on nothing else: it is true for as long as
  // the queue row is, and a failed read has nothing honest to say about it.
  return stateFor(readRequest(mediaType, tmdbId), null, [], result.ok ? result.progress : null);
}

/**
 * Say "it's ready" once, when a row first becomes Ready.
 *
 * The transition is the trigger, so the duplicate case looks after itself: the
 * row is written ready in the same breath, and the next read sees ready already.
 * Nothing is sent when no webhook is configured, and a webhook that is down
 * cannot fail the request that discovered the completion.
 */
async function announceReady(row: { mediaType: MediaType; tmdbId: number }): Promise<void> {
  if (!readNotifyTarget()) return;
  const cached = readCachedTitle(row.mediaType, row.tmdbId);
  const base = loadEnv().baseUrl.replace(/\/+$/, "");
  await notifyReady({
    title: cached?.title ?? null,
    year: cached?.year ?? null,
    mediaType: row.mediaType,
    href: `${base}/browse/${row.mediaType}/${row.tmdbId}`,
  }).catch(() => null);
}

/**
 * Bring the list's in-flight rows back in line with arr, cheaply.
 *
 * The list is the one surface that shows titles nobody opens, and it renders
 * from SQLite alone on purpose: a page must not make twenty sockets. But a row
 * that is never re-read is a row that says "On its way" for a film the family
 * watched last night — which is exactly what this function exists to stop.
 *
 * Cost is flat: one library read and one queue read per app, cached for minutes,
 * so the number of rows never changes the bill. Each row is still written only
 * when arr actually answered; a failed read leaves the row alone rather than
 * inventing a word.
 */
// A minute, the same as a row's status TTL: a library read cached for five
// minutes meant a film that arrived just after a page load could keep saying
// "On its way" five minutes later. The cost is one library read per minute, and
// only while somebody is actually looking at the list.
const SNAPSHOT_TTL_MS = 60_000;
const snapshots = new Map<MediaType, { at: number; value: import("@/server/arr").ArrSnapshot | null }>();

async function snapshotFor(mediaType: MediaType, now: number, deps: ArrDeps) {
  const cached = snapshots.get(mediaType);
  if (cached && now - cached.at < SNAPSHOT_TTL_MS) return cached.value;
  const value = await readArrSnapshot(mediaType, deps);
  snapshots.set(mediaType, { at: now, value });
  return value;
}

/** Test seam: forget the cached library reads. */
export function resetSnapshots(): void {
  snapshots.clear();
}

export async function reconcileInFlight(deps: ArrDeps = {}): Promise<number> {
  const now = deps.now?.() ?? Date.now();
  const inFlight = listRequestRows().filter(
    (row) => row.arrId !== null && (row.status === "requested" || row.status === "downloading"),
  );
  if (inFlight.length === 0) return 0;

  const due = inFlight.filter((row) => now - (row.statusCheckedAt?.getTime() ?? 0) >= STATUS_TTL_MS);
  if (due.length === 0) return 0;

  let changed = 0;
  for (const mediaType of ["movie", "tv"] as const) {
    const group = due.filter((row) => row.mediaType === mediaType);
    if (group.length === 0) continue;

    const snapshot = await snapshotFor(mediaType, now, deps);
    if (!snapshot) continue;

    for (const row of group) {
      if (row.arrId === null) continue;

      // The media server is the household's own answer, and it is a local query:
      // no socket, and it wins over a library that has not imported yet.
      if (ownedTitle(row.mediaType, row.tmdbId)) {
        if (row.status !== "ready") {
          changed += 1;
          await announceReady(row);
        }
        recordStatus({ id: row.id, status: "ready", checkedAt: new Date(now), stale: false, lastError: null });
        continue;
      }

      const status = deriveStatus(
        { inLibrary: true, hasFile: snapshot.files.get(row.arrId) ?? false },
        snapshot.queued.has(row.arrId),
      );
      if (status !== row.status) {
        changed += 1;
        if (status === "ready") await announceReady(row);
      }
      recordStatus({ id: row.id, status, checkedAt: new Date(now), stale: false, lastError: null });
    }
  }

  return changed;
}

/**
 * Undo a tap.
 *
 * The row is kept and marked `cancelled` rather than deleted: the household
 * history is the point of the list, and a row that vanished would look like the
 * request never happened. arr is asked to forget the title, but the files are
 * left where they are — deleting bytes is a different decision from withdrawing
 * a request, and this button only makes the second one.
 *
 * A failed removal changes nothing: the row keeps the word arr last proved and
 * goes stale, which is the same honest shape a failed refresh produces.
 */
export async function cancelRequest(
  { mediaType, tmdbId }: { mediaType: MediaType; tmdbId: number },
  deps: ArrDeps = {},
): Promise<RequestState> {
  const row = readRequest(mediaType, tmdbId);
  if (!row) return stateFor(null, setupBlock(mediaType));

  const now = deps.now?.() ?? Date.now();
  if (row.arrId !== null) {
    const removed = await removeTitle({ mediaType, arrId: row.arrId }, deps);
    if (!removed.ok) {
      recordStatus({ id: row.id, checkedAt: new Date(now), stale: true, lastError: removed.failure });
      return stateFor(readRequest(mediaType, tmdbId), null);
    }
  }

  recordStatus({ id: row.id, status: "cancelled", checkedAt: new Date(now), stale: false, lastError: null });
  return stateFor(readRequest(mediaType, tmdbId), null);
}

/**
 * An admin's yes.
 *
 * The row has been waiting, so the world may have moved while it did. Everything
 * arr is asked again — the defaults, the title, the disk — because the estimate
 * in the row is a memory and the add has to be true now. A disk that has since
 * fallen under the floor stops the approval once and asks for `confirm`, exactly
 * as the ask path does: the admin is the last person to see the number, not
 * exempt from it.
 *
 * A failed approval changes nothing about the queue. The row stays pending, goes
 * stale and keeps the failure, which is the honest shape: nothing was added, and
 * the next tap can try again.
 */
export async function approveRequest(
  { mediaType, tmdbId, confirm = false }: { mediaType: MediaType; tmdbId: number; confirm?: boolean },
  actor: SessionUser | null,
  deps: ArrDeps = {},
): Promise<RequestState> {
  const row = readRequest(mediaType, tmdbId);
  if (!row) return stateFor(null, setupBlock(mediaType));
  // Only a waiting row can be approved: an admin double-tap, or a page left open,
  // must not add a title a second time.
  if (row.status !== "pending") return stateFor(row, null);

  const blocked = setupBlock(mediaType);
  if (blocked) return stateFor(row, blocked);

  const type = integrationFor(mediaType);
  const defaults = await resolveDefaults(type, deps);
  if (!defaults) return stateFor(row, "unset");

  const now = deps.now?.() ?? Date.now();
  // The profile the asker chose, not the one setup happens to say today.
  const profileId = row.qualityProfileId ?? defaults.qualityProfileId;

  // Look up the title before measuring it: a series is sized by its episode
  // count, and that count only exists in the lookup result. A failure here
  // leaves the row pending and says why.
  const tvdbId = readCachedTitle(mediaType, tmdbId)?.externalIds?.tvdbId ?? null;
  const lookup = await lookupTitle({ mediaType, tmdbId, tvdbId }, deps);
  if (!lookup.ok) {
    recordStatus({ id: row.id, checkedAt: new Date(now), stale: true, lastError: lookup.failure });
    return stateFor(readRequest(mediaType, tmdbId), null);
  }
  if (lookup.lookup.kind === "absent") {
    recordStatus({ id: row.id, checkedAt: new Date(now), stale: true, lastError: "notfound" });
    return stateFor(readRequest(mediaType, tmdbId), null);
  }

  const scope = parseSeasonScope(row.seasonScope);
  const episodes = mediaType === "tv" && lookup.lookup.kind === "new" ? episodesForScope(lookup.lookup.draft, scope) : null;
  const facts = await readAskFacts(
    {
      mediaType,
      rootFolder: storedDefaults(type)?.rootFolder ?? defaults.rootFolder,
      qualityProfileId: profileId,
      runtimeMinutes: lookup.lookup.kind === "new" ? draftRuntimeMinutes(lookup.lookup.draft) : null,
      episodes,
    },
    deps,
  );
  if (!confirm) {
    const warning = warningFromFacts(facts);
    if (warning) return stateFor(row, null, [], null, warning);
  }

  const decidedAt = new Date(now);
  const decidedBy = actor?.id ?? null;

  if (lookup.lookup.kind === "inLibrary") {
    recordApproval({ id: row.id, arrId: lookup.lookup.arrId, decidedBy, decidedAt });
    return refreshRequest({ mediaType, tmdbId }, deps);
  }

  // The same body the ask path would have sent, from the profile and scope the
  // row remembers rather than from whatever setup says now.
  const added = await addTitle(
    {
      mediaType,
      tmdbId,
      tvdbId,
      draft: lookup.lookup.draft,
      defaults:
        profileId === defaults.qualityProfileId ? defaults : { ...defaults, qualityProfileId: profileId },
      seasons: scope,
    },
    deps,
  );

  if (!added.ok) {
    recordStatus({ id: row.id, checkedAt: decidedAt, stale: true, lastError: added.failure });
    return stateFor(readRequest(mediaType, tmdbId), null);
  }

  recordApproval({ id: row.id, arrId: added.arrId, decidedBy, decidedAt });
  return stateFor(readRequest(mediaType, tmdbId), null);
}

/**
 * An admin's no.
 *
 * Nothing is sent anywhere: the row keeps the fact that somebody asked, the
 * estimate that was refused, and who said no. It is re-askable like a cancelled
 * request, because the person asking again is new intent rather than a mistake
 * to be corrected.
 */
export async function declineRequest(
  { mediaType, tmdbId }: { mediaType: MediaType; tmdbId: number },
  actor: SessionUser | null,
  deps: ArrDeps = {},
): Promise<RequestState> {
  const row = readRequest(mediaType, tmdbId);
  if (!row) return stateFor(null, setupBlock(mediaType));
  if (row.status !== "pending") return stateFor(row, null);

  recordDecision({
    id: row.id,
    status: "declined",
    decidedBy: actor?.id ?? null,
    decidedAt: new Date(deps.now?.() ?? Date.now()),
  });
  return stateFor(readRequest(mediaType, tmdbId), null);
}

function draftRuntimeMinutes(draft: Record<string, unknown>): number | null {
  const runtime = draft.runtime;
  return typeof runtime === "number" && Number.isFinite(runtime) && runtime > 0 ? Math.round(runtime) : null;
}

/**
 * Turn a tap into a row, or into a sentence saying why not.
 *
 * Order matters and each step is a fact: can this app honour a request at all
 * (SQLite), does the library already have it (a query), does arr know the title
 * (a lookup), does the ask fit on the disk (arr's own numbers), and did the add
 * land (a 201, or a duplicate 400 read as "already"). The row is written only
 * after a definite answer, so a crash cannot strand a request in a state nobody
 * can resolve.
 *
 * `confirm` and `qualityProfileId` are the two ways past the storage warning,
 * and both are explicit: the first says "yes, even so", the second says "then
 * give me the smaller file". Absent both, a warning is a refusal and nothing is
 * written.
 */
export async function createRequest(
  {
    mediaType,
    tmdbId,
    tvdbId,
    seasons,
    confirm = false,
    qualityProfileId = null,
  }: {
    mediaType: MediaType;
    tmdbId: number;
    tvdbId?: number | null;
    seasons?: readonly number[] | null;
    /** The person read the warning and asked anyway. */
    confirm?: boolean;
    /** The person read the warning and chose a cheaper profile instead. */
    qualityProfileId?: number | null;
  },
  actor: SessionUser | null,
  deps: ArrDeps = {},
): Promise<RequestState> {
  // The index is refreshed before the decision, not on every render. If Plex is
  // down `ensurePlexFresh` keeps the previous snapshot and this falls through to
  // arr, so a media-server outage cannot make requests impossible.
  await ensurePlexFresh(deps);

  const owned = ownedTitle(mediaType, tmdbId);
  if (owned) return ownedState(owned);

  // A row that arr already answered for is not re-added under a narrower scope:
  // asking for season 3 of a series somebody asked for whole would otherwise
  // relabel the row and lie about what was requested. Merging scopes is a later
  // lane; refusing is honest until then.
  const settled = readRequest(mediaType, tmdbId);
  // A row already waiting is waiting. The second tap neither re-decides nor
  // re-writes: it reads back the answer the queue already holds.
  if (settled?.status === "pending") return stateFor(settled, null);
  if (settled && settled.arrId !== null && settled.status !== "failed" && settled.status !== "cancelled") {
    return stateFor(settled, null);
  }

  const blocked = setupBlock(mediaType);
  if (blocked) return stateFor(readRequest(mediaType, tmdbId), blocked);

  const type = integrationFor(mediaType);
  const defaults = await resolveDefaults(type, deps);
  if (!defaults) return stateFor(readRequest(mediaType, tmdbId), "unset");

  const lookup = await lookupTitle({ mediaType, tmdbId, tvdbId }, deps);
  if (!lookup.ok) return failRequest({ mediaType, tmdbId, actor, failure: lookup.failure, deps });

  if (lookup.lookup.kind === "absent") {
    return failRequest({ mediaType, tmdbId, actor, failure: "notfound", deps });
  }

  if (lookup.lookup.kind === "inLibrary") {
    // Already there. Adopt it and read its state now, so a film someone owns
    // before asking reads "Ready to watch" rather than a promise to fetch it.
    recordRequest({
      mediaType,
      tmdbId,
      arrId: lookup.lookup.arrId,
      status: "requested",
      requestedBy: actor?.id ?? null,
      checkedAt: null,
      origin: "asked",
      seasonScope: seasons ?? null,
    });
    return refreshRequest({ mediaType, tmdbId }, deps);
  }

  // The chosen profile is measured like any other: picking a smaller file is a
  // decision about which copy, not permission to fill the disk. So both gates
  // run on whatever profile would actually be added.
  //
  // There are two, and they answer different questions. The floor is the
  // person's — "this would leave you with nothing, are you sure" — and `confirm`
  // answers it. The approval gate is the household's — "this is more than we
  // agreed to spend" — and nothing the asker taps answers it. One read of arr's
  // numbers feeds both, so they cannot disagree about the same ask.
  const chosenProfileId = qualityProfileId ?? defaults.qualityProfileId;
  // A series is priced by its episodes, and the draft's own season statistics are
  // the only count the app has before anything is added: Sonarr has no episode
  // rows for a show it does not track yet.
  const scope = seasons ?? null;
  const episodes = mediaType === "tv" ? episodesForScope(lookup.lookup.draft, scope) : null;
  const facts = await readAskFacts(
    {
      mediaType,
      // The folder the admin set is where the bytes land; the defaults object
      // is the same row, but spelled out here so a future defaults change
      // cannot silently point the estimate at a different disk.
      rootFolder: storedDefaults(type)?.rootFolder ?? defaults.rootFolder,
      qualityProfileId: chosenProfileId,
      runtimeMinutes: draftRuntimeMinutes(lookup.lookup.draft),
      episodes,
    },
    deps,
  );
  const decision = decideAsk({
    mediaType,
    estimateBytes: facts?.estimateBytes ?? null,
    freeBytes: facts?.freeBytes ?? null,
    policy: readApprovalPolicy(),
  });

  if (!confirm) {
    // `needsApproval` travels with the warning so the sentence can say both
    // facts at once: confirming the floor is not the asker's way past a queue.
    const warning = warningFromFacts(facts, decision.pending);
    if (warning) return stateFor(readRequest(mediaType, tmdbId), null, [], null, warning);
  }

  if (decision.pending) {
    // Held, not failed. Nothing has been sent, the row is the queue, and the
    // asker's chip says who has it rather than implying a download started.
    recordPending({
      mediaType,
      tmdbId,
      requestedBy: actor?.id ?? null,
      estimatedBytes: facts?.estimateBytes ?? null,
      qualityProfileId: chosenProfileId,
      seasonScope: seasons ?? null,
    });
    return stateFor(readRequest(mediaType, tmdbId), null);
  }

  const added = await addTitle(
    {
      mediaType,
      tmdbId,
      tvdbId,
      draft: lookup.lookup.draft,
      // Only the profile can differ from the admin's setup: a person who chose a
      // smaller file gets that profile, and the folder and language stay put.
      defaults:
        chosenProfileId === defaults.qualityProfileId
          ? defaults
          : { ...defaults, qualityProfileId: chosenProfileId },
      seasons: seasons ?? null,
    },
    deps,
  );

  if (!added.ok) return failRequest({ mediaType, tmdbId, actor, failure: added.failure, deps });

  recordRequest({
    mediaType,
    tmdbId,
    arrId: added.arrId,
    status: "requested",
    requestedBy: actor?.id ?? null,
    seasonScope: seasons ?? null,
    checkedAt: new Date(deps.now?.() ?? Date.now()),
    origin: "asked",
  });

  return stateFor(readRequest(mediaType, tmdbId), null);
}

/**
 * The proactive probe: the title page asks arr after first paint whether
 * someone already added this title.
 *
 * It writes only on a positive answer, and the row remembers `origin: "arr"`
 * so the chip can say *Already in Radarr* rather than promising a download
 * nobody asked this app to start. A failed probe is silent — it adds a fact or
 * nothing; it must not replace a working "Ask for it" with a failure sentence
 * the person did not provoke by tapping.
 *
 * The route's `hasSeenTitle` guard runs before this, so the ids here are ones
 * the app has already cached or requested.
 */
export async function probeRequest(
  { mediaType, tmdbId, tvdbId }: { mediaType: MediaType; tmdbId: number; tvdbId?: number | null },
  deps: ArrDeps = {},
): Promise<RequestState> {
  const owned = ownedTitle(mediaType, tmdbId);
  if (owned) return ownedState(owned);

  // A row is already a definite answer. Probing again would be a socket spent
  // to learn something the chip is already showing.
  const existing = readRequest(mediaType, tmdbId);
  if (existing) return stateFor(existing, null);

  const blocked = setupBlock(mediaType);
  if (blocked) return stateFor(null, blocked);

  const probe = await probeTitle({ mediaType, tmdbId, tvdbId }, deps);
  if (!probe.ok || probe.arrId === null) {
    return {
      status: "none",
      checkedAt: null,
      stale: false,
      failure: null,
      blocked: null,
      sources: [],
      progress: null,
      seasons: null,
      warning: null,
    };
  }

  recordRequest({
    mediaType,
    tmdbId,
    arrId: probe.arrId,
    status: "requested",
    requestedBy: null,
    checkedAt: null,
    origin: "arr",
  });

  // checkedAt is null, so this reads the title and queue now and settles on
  // Ready to watch / Downloading / Already in arr.
  return refreshRequest({ mediaType, tmdbId }, deps);
}

/**
 * Record a failure without inventing a row that claims progress.
 *
 * If there is no row yet there is nothing to own: the person reads the sentence
 * on the title page and can try again. If a row exists its `arrId` and word are
 * left alone — a failed *refresh* is not evidence that a request stopped.
 */
function failRequest({
  mediaType,
  tmdbId,
  actor,
  failure,
  deps,
}: {
  mediaType: MediaType;
  tmdbId: number;
  actor: SessionUser | null;
  failure: RequestFailure;
  deps: ArrDeps;
}): RequestState {
  const existing = readRequest(mediaType, tmdbId);
  const now = new Date(deps.now?.() ?? Date.now());

  if (existing) {
    recordStatus({
      id: existing.id,
      ...(existing.arrId === null ? { status: "failed" as const } : {}),
      checkedAt: now,
      stale: true,
      lastError: failure,
    });
    void actor;
    return stateFor(readRequest(mediaType, tmdbId), null);
  }

  return {
    status: "none",
    checkedAt: null,
    stale: true,
    failure,
    blocked: null,
    sources: [],
    progress: null,
    seasons: null,
    warning: null,
  };
}

/**
 * Every request, newest first, resolved from SQLite alone.
 *
 * The title comes from lane 1's cache by `(tmdbId, mediaType)`; a title that was
 * never cached renders the same initial-letter box the title page uses. The list
 * deliberately does not refresh any row: twenty rows would be twenty arr calls,
 * and the chip on a title page is where freshness is worth a socket.
 */
export function listRequests(): RequestListItem[] {
  const db = getDb();
  return listRequestRows().map((row) => {
    const cached: ShelfTitle | null = readCachedTitle(row.mediaType, row.tmdbId);
    const requestedBy = row.requestedBy
      ? (db.select().from(user).where(eq(user.id, row.requestedBy)).get()?.name ?? null)
      : null;

    return {
      ...stateFor(row, null),
      id: row.id,
      mediaType: row.mediaType,
      tmdbId: row.tmdbId,
      title: cached?.title ?? null,
      year: cached?.year ?? null,
      posterPath: cached?.posterPath ?? null,
      tvdbId: cached?.externalIds?.tvdbId ?? null,
      requestedBy: requestedBy ? (requestedBy.trim().split(/\s+/)[0] ?? null) : null,
      origin: row.origin,
      estimatedBytes: row.estimatedBytes,
      createdAt: row.createdAt,
    };
  });
}

/**
 * The state as JSON: one serialiser for the route and the page.
 *
 * A `Date` in a client prop is a boundary question nobody should have to answer
 * twice, so the same function serves the POST's response and the server
 * component's initial paint.
 */
export function toView(state: RequestState): RequestStateView {
  return {
    status: state.status,
    checkedAt: state.checkedAt ? state.checkedAt.toISOString() : null,
    stale: state.stale,
    failure: state.failure,
    blocked: state.blocked,
    sources: state.sources,
    progress: state.progress,
    seasons: state.seasons,
    warning: state.warning,
  };
}
