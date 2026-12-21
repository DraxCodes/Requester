import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WeeklyChart } from "@/components/admin/weekly-chart";
import { parsePage } from "@/server/admin/page";

/**
 * The URL is the only pagination state, so the parser is where a bad value has
 * to stop. Every branch here is reachable from a typed address bar.
 */

describe("parsePage", () => {
  it("reads the first value of a repeated parameter", () => {
    expect(parsePage(["2", "3"], 23, 10).page).toBe(2);
  });

  it("turns an empty list into page one of one", () => {
    expect(parsePage(undefined, 0, 10)).toMatchObject({
      page: 1,
      pageCount: 1,
      total: 0,
      offset: 0,
      from: 0,
      to: 0,
    });
  });

  it("pages 23 rows at ten", () => {
    expect(parsePage(undefined, 23, 10)).toMatchObject({
      page: 1,
      pageCount: 3,
      offset: 0,
      from: 1,
      to: 10,
    });
    expect(parsePage("2", 23, 10)).toMatchObject({ page: 2, offset: 10, from: 11, to: 20 });
    expect(parsePage("3", 23, 10)).toMatchObject({ page: 3, offset: 20, from: 21, to: 23 });
  });

  it("clamps a page before the first and after the last", () => {
    expect(parsePage("0", 23, 10).page).toBe(1);
    expect(parsePage("-4", 23, 10).page).toBe(1);
    expect(parsePage("abc", 23, 10).page).toBe(1);
    expect(parsePage("2.7", 23, 10).page).toBe(1);
    expect(parsePage("999", 23, 10)).toMatchObject({ page: 3, from: 21, to: 23 });
  });

  it("keeps the page size inside a sane bound", () => {
    expect(parsePage("1", 23, 0).pageSize).toBe(1);
    expect(parsePage("1", 23, -5).pageSize).toBe(1);
    expect(parsePage("1", 23, 1_000).pageSize).toBe(100);
    expect(parsePage("1", 23, 10).pageSize).toBe(10);
  });
});

describe("WeeklyChart", () => {
  it("renders SVG bar titles as a single text node without SSR comment separators", () => {
    const html = renderToStaticMarkup(
      createElement(WeeklyChart, {
        weeks: [{ start: Date.UTC(2026, 11, 14), movie: 3, tv: 1 }],
        historyTotal: 4,
      }),
    );

    expect(html).toContain("<title>3 films in the week of 14 Dec</title>");
    expect(html).toContain("<title>1 series in the week of 14 Dec</title>");
    expect(html).not.toMatch(/<title>[^<]*<!--/);
  });
});