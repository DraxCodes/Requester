import { describe, expect, it } from "vitest";
import {
  askedLabel,
  checkedLabel,
  failureSentence,
  integrationFor,
  requestLabel,
  REQUEST_BUSY_LABEL,
  statusRank,
  type RequestFailure,
} from "@/lib/request-copy";

/**
 * The lane's words, pinned.
 *
 * The capture photographs every state a run can reach, with one gap it cannot
 * take: the *unset* sentence for a non-admin. Reaching it needs an account that
 * is neither the admin nor the person the capture signed in as, and the seed
 * creates exactly one account, so the second half of that branch is asserted
 * here instead. Everything else is a cheap guard against the drift the copy
 * module exists to prevent — two surfaces, one sentence.
 */

describe("the five labels", () => {
  it("gives every state one word, and none of them a release date", () => {
    const labels = (["none", "requested", "downloading", "ready", "failed"] as const).map((status) =>
      requestLabel(status),
    );
    expect(new Set(labels).size).toBe(5);
    expect(labels.join("|")).toBe("Ask for it|On its way|Downloading|Ready to watch|Try again");
    for (const label of labels) expect(label.toLowerCase()).not.toMatch(/released|ended/);
  });

  it("names the app for a title arr already tracks", () => {
    expect(requestLabel("inArr", "radarr")).toBe("Already in Radarr");
    expect(requestLabel("inArr", "sonarr")).toBe("Already in Sonarr");
    expect(requestLabel("inArr")).toBe("Already in your library");
  });

  it("keeps the busy word in place rather than a spinner somewhere else", () => {
    expect(REQUEST_BUSY_LABEL).toBe("Asking…");
  });
});

describe("one sentence per failure", () => {
  const failures: RequestFailure[] = ["unconfigured", "unset", "unreachable", "refused", "rejected", "notfound"];

  it("names the app it is about, for both media types", () => {
    expect(failureSentence("unreachable", "radarr", { isAdmin: false })).toContain("Radarr");
    expect(failureSentence("unreachable", "sonarr", { isAdmin: false })).toContain("Sonarr");
    expect(integrationFor("movie")).toBe("radarr");
    expect(integrationFor("tv")).toBe("sonarr");
  });

  it("asks an admin to act and everyone else to ask", () => {
    expect(failureSentence("unset", "radarr", { isAdmin: true })).toBe(
      "Choose a quality profile and folder on Requests, then try again.",
    );
    // The branch no screenshot reaches: a signed-in member, not the seeded admin.
    expect(failureSentence("unset", "radarr", { isAdmin: false })).toBe(
      "Requests need one setup step. Ask your admin to finish request setup.",
    );
    expect(failureSentence("unconfigured", "sonarr", { isAdmin: false })).toBe(
      "Sonarr isn’t connected. Ask your admin to add it in Integrations.",
    );
  });

  it("never puts a status code, HTTP, oops or a success cliche on a surface a person reads", () => {
    for (const failure of failures) {
      for (const isAdmin of [true, false]) {
        for (const type of ["radarr", "sonarr"] as const) {
          const sentence = failureSentence(failure, type, { isAdmin });
          expect(sentence, `${failure} for ${type}`).toBeTruthy();
          expect(sentence).not.toMatch(/\b(?:4\d\d|5\d\d)\b|HTTP|oops|successfully/i);
          // One paragraph: the failure may be two short sentences ("Is it
          // running?"), but it never grows a second block of text.
          expect(sentence).not.toContain("\n");
          expect(sentence?.match(/\./g)?.length ?? 0).toBeLessThanOrEqual(2);
        }
      }
    }
    expect(failureSentence(null, "radarr", { isAdmin: false })).toBeNull();
  });
});

describe("freshness and order", () => {
  const at = (minutesAgo: number) => new Date(Date.UTC(2026, 10, 18, 12, 0) - minutesAgo * 60_000);
  const now = Date.UTC(2026, 10, 18, 12, 0);

  it("says nothing about a check that just happened, then ages in one voice", () => {
    expect(checkedLabel(at(0.5), false, now)).toBeNull();
    expect(checkedLabel(at(1), false, now)).toBe("Checked 1 minute ago");
    expect(checkedLabel(at(120), false, now)).toBe("Checked 2 hours ago");
    expect(checkedLabel(at(48 * 60), false, now)).toBe("Checked 2 days ago");
    expect(checkedLabel(at(5), true, now)).toContain("didn’t answer just now");
    expect(checkedLabel(null, false, now)).toBeNull();
  });

  it("reads a request's age as just now, minutes, hours, yesterday, days", () => {
    expect(askedLabel(at(0.5), now)).toBe("just now");
    expect(askedLabel(at(30), now)).toBe("30 minutes ago");
    expect(askedLabel(at(60 * 5), now)).toBe("5 hours ago");
    expect(askedLabel(at(60 * 26), now)).toBe("yesterday");
    expect(askedLabel(at(60 * 24 * 4), now)).toBe("4 days ago");
  });

  it("ranks a refresh's states so it can never walk the chip backwards", () => {
    const order = (["none", "failed", "requested", "inArr", "downloading", "ready"] as const).map(statusRank);
    expect(order).toEqual([0, 0, 1, 1, 2, 3]);
    for (let i = 1; i < order.length; i += 1) expect(order[i]!).toBeGreaterThanOrEqual(order[i - 1]!);
  });
});