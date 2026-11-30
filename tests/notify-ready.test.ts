import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { appSetting } from "@/server/db/schema";
import {
  NOTIFY_WEBHOOK_KEY,
  clearNotifyTarget,
  normalizeWebhookUrl,
  notifyReady,
  notifySummary,
  readyPayload,
  readyText,
  readNotifyTarget,
  saveNotifyTarget,
  sendWebhook,
} from "@/server/notify";

const HOOK = "https://discord.com/api/webhooks/1234567890/abcdef";

function recorder(reply: { status: number }) {
  const calls: { url: string; body: unknown }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({ url: String(input), body: init.body ? JSON.parse(String(init.body)) : null });
    return new Response("{}", { status: reply.status });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

describe("normalizeWebhookUrl", () => {
  it("keeps an http(s) webhook", () => {
    expect(normalizeWebhookUrl(HOOK)).toEqual({ ok: true, value: HOOK });
  });

  it("allows a query because ntfy publishes to one", () => {
    const ntfy = "https://ntfy.sh/requester?auth=abc";
    expect(normalizeWebhookUrl(ntfy).ok).toBe(true);
  });

  it("refuses a scheme it cannot post to", () => {
    expect(normalizeWebhookUrl("ftp://example.com/hook").ok).toBe(false);
    expect(normalizeWebhookUrl("javascript:alert(1)").ok).toBe(false);
  });

  it("refuses embedded credentials and fragments", () => {
    expect(normalizeWebhookUrl("https://user:pass@example.com/hook").ok).toBe(false);
    expect(normalizeWebhookUrl("https://example.com/hook#frag").ok).toBe(false);
  });

  it("asks for something rather than saving nothing", () => {
    expect(normalizeWebhookUrl("   ").ok).toBe(false);
  });
});

describe("readyPayload", () => {
  it("writes one body three receivers understand", () => {
    const payload = readyPayload({
      title: "Dunkirk",
      year: 2017,
      mediaType: "movie",
      href: "https://app.example/browse/movie/374720",
    });

    expect(payload.message).toBe("Dunkirk (2017) is ready to watch.");
    expect(payload.text).toBe(payload.message);
    expect(payload.title).toBe("Requester");
    // Discord reads `content`, and a link is only useful when there is one.
    expect(payload.content).toContain("https://app.example/browse/movie/374720");
    expect(payload.click).toBe("https://app.example/browse/movie/374720");
  });

  it("names the kind when the title was never cached", () => {
    expect(readyText({ title: null, year: null, mediaType: "tv", href: null })).toBe(
      "A series is ready to watch.",
    );
    expect(readyText({ title: null, year: null, mediaType: "movie", href: null })).toBe(
      "A film is ready to watch.",
    );
  });
});

describe("sendWebhook", () => {
  it("posts the body once", async () => {
    const { fetchImpl, calls } = recorder({ status: 200 });
    const result = await sendWebhook(HOOK, { content: "hi" }, fetchImpl);

    expect(result).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(HOOK);
    expect(calls[0]?.body).toEqual({ content: "hi" });
  });

  it("reports a refusal rather than throwing", async () => {
    const { fetchImpl } = recorder({ status: 401 });
    expect(await sendWebhook(HOOK, {}, fetchImpl)).toEqual({ ok: false, failure: "refused" });
  });

  it("reports an unreachable host rather than throwing", async () => {
    const fetchImpl = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    expect(await sendWebhook(HOOK, {}, fetchImpl)).toEqual({ ok: false, failure: "unreachable" });
  });
});

describe("the stored target", () => {
  beforeEach(() => {
    clearNotifyTarget();
  });

  it("saves encrypted and reads back masked", () => {
    expect(notifySummary().configured).toBe(false);
    expect(saveNotifyTarget(HOOK).ok).toBe(true);

    expect(readNotifyTarget()?.url).toBe(HOOK);
    const summary = notifySummary();
    expect(summary.configured).toBe(true);
    expect(summary.masked).not.toContain("abcdef");
    expect(summary.masked.endsWith("cdef")).toBe(true);

    // Never the plaintext, in any column.
    const row = getDb().select().from(appSetting).all().find((r) => r.key === NOTIFY_WEBHOOK_KEY);
    expect(JSON.stringify(row)).not.toContain("discord.com");
  });

  it("refuses to save something that is not a URL", () => {
    expect(saveNotifyTarget("not a url").ok).toBe(false);
    expect(notifySummary().configured).toBe(false);
  });

  it("sends nothing at all when no target is set", async () => {
    const { fetchImpl, calls } = recorder({ status: 200 });
    expect(await notifyReady({ title: "Dunkirk", year: 2017, mediaType: "movie", href: null }, fetchImpl)).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("sends through the stored target when one exists", async () => {
    saveNotifyTarget(HOOK);
    const { fetchImpl, calls } = recorder({ status: 200 });
    const result = await notifyReady({ title: "Dunkirk", year: 2017, mediaType: "movie", href: null }, fetchImpl);

    expect(result).toEqual({ ok: true });
    expect(calls[0]?.url).toBe(HOOK);
    expect(String((calls[0]?.body as { message: string }).message)).toContain("Dunkirk");
  });
});