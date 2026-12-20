import { describe, expect, it } from "vitest";
import {
  matchesView,
  parseSort,
  parseView,
  requestsHref,
  sortRequests,
} from "@/lib/request-filter";

const at = (iso: string) => new Date(iso);

describe("parseView / parseSort", () => {
  it("treats an unknown value as the widest cut", () => {
    expect(parseView(undefined)).toBe("all");
    expect(parseView("nonsense")).toBe("all");
    expect(parseView("waiting")).toBe("waiting");
  });

  it("defaults the order to newest first", () => {
    expect(parseSort(undefined)).toBe("newest");
    expect(parseSort("oldest")).toBe("oldest");
    expect(parseSort("sideways")).toBe("newest");
  });
});

describe("matchesView", () => {
  it("counts pending, inArr, and in-flight words as still coming", () => {
    expect(matchesView({ status: "pending", requestedBy: "Dev" }, "waiting", null)).toBe(true);
    expect(matchesView({ status: "requested", requestedBy: "Dev" }, "waiting", null)).toBe(true);
    expect(matchesView({ status: "downloading", requestedBy: "Dev" }, "waiting", null)).toBe(true);
    expect(matchesView({ status: "inArr", requestedBy: "Dev" }, "waiting", null)).toBe(true);
    expect(matchesView({ status: "ready", requestedBy: "Dev" }, "waiting", null)).toBe(false);
  });

  it("shows only arrivals under ready", () => {
    expect(matchesView({ status: "ready", requestedBy: null }, "ready", null)).toBe(true);
    expect(matchesView({ status: "cancelled", requestedBy: null }, "ready", null)).toBe(false);
  });

  it("matches mine by requestedById when available, distinguishing shared first names", () => {
    expect(matchesView({ status: "ready", requestedBy: "Alex", requestedById: "u1" }, "mine", "u1")).toBe(true);
    expect(matchesView({ status: "ready", requestedBy: "Alex", requestedById: "u2" }, "mine", "u1")).toBe(false);
    expect(matchesView({ status: "ready", requestedBy: "Alex", requestedById: null }, "mine", "u1")).toBe(false);
    // Fallback when requestedById is omitted
    expect(matchesView({ status: "ready", requestedBy: "Drax" }, "mine", "Drax")).toBe(true);
    expect(matchesView({ status: "ready", requestedBy: "Dev" }, "mine", "Drax")).toBe(false);
    expect(matchesView({ status: "ready", requestedBy: "Drax" }, "mine", null)).toBe(false);
    expect(matchesView({ status: "ready", requestedBy: null }, "mine", "Drax")).toBe(false);
  });
});

describe("sortRequests", () => {
  const rows = [
    { status: "ready", createdAt: at("2026-11-01T10:00:00Z"), title: "A" },
    { status: "failed", createdAt: at("2026-11-03T10:00:00Z"), title: "B" },
    { status: "requested", createdAt: at("2026-11-02T10:00:00Z"), title: "C" },
  ];

  it("sorts newest first by default", () => {
    expect(sortRequests(rows, "newest").map((row) => row.title)).toEqual(["B", "C", "A"]);
  });

  it("sorts oldest first when asked", () => {
    expect(sortRequests(rows, "oldest").map((row) => row.title)).toEqual(["A", "C", "B"]);
  });

  it("puts the word that needs a person at the top", () => {
    expect(sortRequests(rows, "status").map((row) => row.title)).toEqual(["B", "C", "A"]);
  });

  it("leaves the caller's array alone", () => {
    const before = rows.map((row) => row.title);
    sortRequests(rows, "oldest");
    expect(rows.map((row) => row.title)).toEqual(before);
  });
});

describe("requestsHref", () => {
  it("omits the defaults, so the plain list is the plain URL", () => {
    expect(requestsHref({ view: "all", sort: "newest" })).toBe("/requests");
  });

  it("keeps the other half of the state", () => {
    expect(requestsHref({ view: "ready", sort: "oldest" })).toBe("/requests?view=ready&sort=oldest");
    expect(requestsHref({ view: "waiting", sort: "newest" })).toBe("/requests?view=waiting");
  });
});