import { NextResponse } from "next/server";
import { getSessionUser } from "@/server/auth/session";
import { loadEnv } from "@/server/env";
import type { MediaType } from "@/server/metadata";
import { approveRequest, cancelRequest, createRequest, declineRequest, hasSeenTitle, probeRequest, refreshRequest, toView } from "@/server/requests";

export const dynamic = "force-dynamic";

/**
 * The only write path in this lane.
 *
 * One POST with an `intent`, rather than two handlers: the session check, the
 * id validation and the TTL bound must not be able to diverge between "ask for
 * it" and "ask how it is going". `/requests` and the title page's chip both come
 * through here, so there is exactly one place a request can be created.
 *
 * What this route refuses is as important as what it accepts. An unauthenticated
 * caller gets 401 before the body is parsed. A well-formed id the app has never
 * seen — no cached title and no row — gets 404 before any socket is opened, which
 * is what stops an arbitrary integer from spending the admin's arr key.
 */

type Body = {
  mediaType: MediaType;
  tmdbId: number;
  tvdbId?: number | null;
  intent: "request" | "refresh" | "probe" | "cancel" | "approve" | "decline";
  /** Seasons to monitor. Absent or empty means the whole series. */
  seasons: number[] | null;
  /** The person read the storage warning and asked anyway. */
  confirm: boolean;
  /** The person read the storage warning and chose a cheaper profile. */
  qualityProfileId: number | null;
};

const MEDIA_TYPES: Record<MediaType, true> = { movie: true, tv: true };

function parseBody(raw: unknown): Body | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;

  const mediaType = value.mediaType;
  if (typeof mediaType !== "string" || !Object.hasOwn(MEDIA_TYPES, mediaType)) return null;

  const tmdbId = value.tmdbId;
  if (typeof tmdbId !== "number" || !Number.isInteger(tmdbId) || tmdbId <= 0 || tmdbId > 99_999_999) return null;

  const intent = value.intent;
  if (
    intent !== "request" &&
    intent !== "refresh" &&
    intent !== "probe" &&
    intent !== "cancel" &&
    intent !== "approve" &&
    intent !== "decline"
  ) {
    return null;
  }

  const seasonsRaw = value.seasons;
  let seasons: number[] | null = null;
  if (seasonsRaw !== undefined && seasonsRaw !== null) {
    if (!Array.isArray(seasonsRaw) || seasonsRaw.length > 60) return null;
    if (seasonsRaw.length > 0) {
      for (const entry of seasonsRaw) {
        if (typeof entry !== "number" || !Number.isInteger(entry) || entry < 0 || entry > 9999) {
          return null;
        }
      }
      seasons = [...new Set(seasonsRaw as number[])].sort((a, b) => a - b);
    }
  }

  const tvdbId = value.tvdbId;
  const cleanTvdbId =
    typeof tvdbId === "number" && Number.isInteger(tvdbId) && tvdbId > 0 && tvdbId < 99_999_999 ? tvdbId : null;

  // The two ways past a storage warning. Anything else about them — a string, a
  // negative id — is not a decision a person can have made by tapping, so it
  // reads as "no override" rather than failing the ask.
  const confirm = value.confirm === true;
  const profileRaw = value.qualityProfileId;
  const qualityProfileId =
    typeof profileRaw === "number" && Number.isInteger(profileRaw) && profileRaw > 0 && profileRaw < 99_999_999
      ? profileRaw
      : null;

  return { mediaType: mediaType as MediaType, tmdbId, tvdbId: cleanTvdbId, intent, seasons, confirm, qualityProfileId };
}

function isTrustedOrigin(origin: string): boolean {
  const env = loadEnv();
  const allowed = new Set<string>([new URL(env.baseUrl).origin]);
  for (const entry of env.trustedOrigins) {
    try {
      allowed.add(new URL(entry).origin);
    } catch {
      allowed.add(entry);
    }
  }
  return allowed.has(origin);
}

export async function POST(request: Request) {
  const current = await getSessionUser();
  if (!current) return NextResponse.json({ error: "Sign in first." }, { status: 401 });

  const origin = request.headers.get("origin");
  if (origin !== null && !isTrustedOrigin(origin)) {
    return NextResponse.json({ error: "Cross-site requests are not allowed." }, { status: 403 });
  }

  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.startsWith("application/json")) {
    return NextResponse.json({ error: "Content-Type must be application/json." }, { status: 415 });
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "That request made no sense." }, { status: 400 });
  }

  const body = parseBody(raw);
  if (!body) return NextResponse.json({ error: "That request made no sense." }, { status: 400 });

  // "Have we ever seen this title?" — a cache row from browse, or a request row
  // from earlier. Nothing else is allowed to reach arr.
  if (!hasSeenTitle(body.mediaType, body.tmdbId)) {
    return NextResponse.json({ error: "We don’t know that title." }, { status: 404 });
  }

  if (body.intent === "refresh") {
    return NextResponse.json(toView(await refreshRequest(body, {}, current)), { status: 200 });
  }

  if (body.intent === "probe") {
    return NextResponse.json(toView(await probeRequest(body, {}, current)), { status: 200 });
  }

  if (body.intent === "cancel") {
    const cancelled = await cancelRequest(body, current);
    if (cancelled.forbidden) {
      return NextResponse.json({ error: "You cannot cancel this request." }, { status: 403 });
    }
    return NextResponse.json(toView(cancelled), { status: 200 });
  }

  // A decision belongs to an admin, and the route says so itself: the page's
  // guard does not cover a public endpoint, and a refusal here changes nothing.
  if (body.intent === "approve" || body.intent === "decline") {
    if (current.role !== "admin") {
      return NextResponse.json({ error: "Only an admin can decide a request." }, { status: 403 });
    }

    if (body.intent === "decline") {
      return NextResponse.json(toView(await declineRequest(body, current)), { status: 200 });
    }
    return NextResponse.json(toView(await approveRequest(body, current)), { status: 200 });
  }

  const state = await createRequest(body, current);
  if (state.invalidQualityProfile) {
    return NextResponse.json({ error: "That quality profile cannot be selected." }, { status: 400 });
  }
  // A failure is still a 200: the sentence is the answer, and a 4xx/5xx here
  // would make the chip's own explanation look like a broken page.
  return NextResponse.json(toView(state), { status: 200 });
}

/** Everything else about a title's request is read on the page, not here. */
export async function GET() {
  return NextResponse.json({ error: "Use POST." }, { status: 405, headers: { allow: "POST" } });
}