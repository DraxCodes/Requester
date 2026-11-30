import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// `useRouter` asserts an app-router context, which a static render has none of.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { LiveRefresh } from "@/components/request/live-refresh";

/**
 * The timer itself needs a DOM and a router, so what is asserted here is the
 * marker a page can read: `data-live-refresh` is on exactly while something is
 * arriving, which is the condition the interval is created under.
 */
describe("LiveRefresh", () => {
  it("marks itself on while something is arriving", () => {
    const html = renderToStaticMarkup(createElement(LiveRefresh, { active: true, intervalMs: 45_000 }));
    expect(html).toContain('data-live-refresh="on"');
    expect(html).toContain('data-live-refresh-ms="45000"');
  });

  it("marks itself off once every row is settled", () => {
    const html = renderToStaticMarkup(createElement(LiveRefresh, { active: false }));
    expect(html).toContain('data-live-refresh="off"');
  });
});
