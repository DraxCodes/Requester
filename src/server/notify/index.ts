import { decryptSecret, encryptSecret, maskSecret } from "@/server/crypto";
import { loadEnv } from "@/server/env";
import { readSetting, removeSetting, writeSetting } from "@/server/settings/store";
import type { MediaType } from "@/server/metadata";

/**
 * "It's ready" — the one notification this app sends.
 *
 * A request app that never tells you anything is a page you have to remember to
 * visit, so the household ends up asking "is it there yet?" in a room instead of
 * asking the app. One webhook on the transition into Ready fixes that without a
 * mail server, a push service or a background worker.
 *
 * The payload is deliberately generic: `content` is what Discord reads, `text`
 * is what ntfy publishes, and `title`/`message` are what Gotify expects. One
 * body, three receivers, and nothing silently delivered to a fourth.
 *
 * The URL is a bearer credential — anybody holding it can post into the channel —
 * so it is encrypted at rest exactly like an arr key and only ever shown masked.
 */

export const NOTIFY_WEBHOOK_KEY = "notify.webhook";

export type NotifyTarget = { url: string; source: "settings" | "env" };
export type UrlCheck = { ok: true; value: string } | { ok: false; error: string };

/**
 * The same shape rules as an arr address: http(s), no embedded credentials, no
 * fragment. A query string is allowed because ntfy publishes to `?topic=`-style
 * endpoints, and this URL belongs to the operator's own service either way.
 */
export function normalizeWebhookUrl(raw: string): UrlCheck {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: "Paste the webhook URL, for example a Discord channel webhook." };

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, error: "That is not a complete URL. Include http:// or https://." };
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, error: "Only http:// and https:// addresses can be used." };
  }
  if (url.username || url.password) {
    return { ok: false, error: "Remove the username and password from the URL." };
  }
  if (url.hash) return { ok: false, error: "Remove the #fragment from the address." };

  return { ok: true, value: url.toString() };
}

export function readNotifyTarget(): NotifyTarget | null {
  const stored = readSetting(NOTIFY_WEBHOOK_KEY);
  if (stored) {
    try {
      const value = decryptSecret(stored).trim();
      if (value) return { url: value, source: "settings" };
    } catch {
      // A changed ENCRYPTION_KEY makes the row unreadable; the env fallback
      // below is still allowed to serve rather than take notifications down.
    }
  }

  const fromEnv = loadEnv().notifyWebhookUrl?.trim();
  return fromEnv ? { url: fromEnv, source: "env" } : null;
}

export function notifySummary(): { configured: boolean; masked: string; source: "settings" | "env" | null; readable: boolean } {
  const stored = readSetting(NOTIFY_WEBHOOK_KEY);
  const storedUnreadable = stored !== null && safeDecrypt(stored) === null;
  const target = readNotifyTarget();
  if (!target) {
    if (storedUnreadable) {
      return {
        configured: true,
        masked: "unreadable — paste it again",
        source: "settings",
        readable: false,
      };
    }
    return { configured: false, masked: "not set", source: null, readable: true };
  }

  return {
    configured: true,
    masked: maskSecret(target.url),
    source: target.source,
    readable: true,
  };
}

function safeDecrypt(payload: string): string | null {
  try {
    return decryptSecret(payload);
  } catch {
    return null;
  }
}

export function saveNotifyTarget(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const checked = normalizeWebhookUrl(raw);
  if (!checked.ok) return checked;
  writeSetting(NOTIFY_WEBHOOK_KEY, encryptSecret(checked.value));
  return { ok: true, url: checked.value };
}

export function clearNotifyTarget(): void {
  removeSetting(NOTIFY_WEBHOOK_KEY);
}

export type NotifyFailure = "unconfigured" | "unreachable" | "refused";

export type ReadyMessage = {
  title: string | null;
  year: number | null;
  mediaType: MediaType;
  /** Absolute link back to the title, when the app knows its public origin. */
  href: string | null;
};

export function readyText({ title, year, mediaType }: ReadyMessage): string {
  const name = title ? (year ? `${title} (${year})` : title) : mediaType === "tv" ? "A series" : "A film";
  return `${name} is ready to watch.`;
}

/** Whether a webhook URL targets an ntfy topic endpoint rather than a JSON webhook. */
export function isNtfyUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const ntfyHost =
      host === "ntfy.sh" || host.endsWith(".ntfy.sh") || host === "ntfy" || host.startsWith("ntfy.");
    return ntfyHost && parsed.pathname.length > 1;
  } catch {
    return false;
  }
}

/**
 * Post one message. Never throws, never logs the URL: the caller gets an enum.
 *
 * A short timeout on purpose — this runs inside the request that discovered the
 * completion, and a dead webhook must not hold a page render open.
 */
export async function sendWebhook(
  url: string,
  body: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true } | { ok: false; failure: NotifyFailure }> {
  const ntfy = isNtfyUrl(url);
  const headers: Record<string, string> = ntfy
    ? {
        "content-type": "text/plain; charset=utf-8",
        title: typeof body.title === "string" && body.title ? body.title : "Requester",
        ...(typeof body.click === "string" && body.click ? { click: body.click } : {}),
      }
    : { "content-type": "application/json" };
  const payload = ntfy
    ? typeof body.text === "string"
      ? body.text
      : typeof body.message === "string"
        ? body.message
        : typeof body.content === "string"
          ? body.content
          : JSON.stringify(body)
    : JSON.stringify(body);

  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers,
      body: payload,
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    await response.body?.cancel().catch(() => undefined);
    return response.ok ? { ok: true } : { ok: false, failure: "refused" };
  } catch {
    return { ok: false, failure: "unreachable" };
  }
}

export function readyPayload(message: ReadyMessage): Record<string, unknown> {
  const text = readyText(message);
  return {
    content: message.href ? `${text} ${message.href}` : text,
    text,
    title: "Requester",
    message: text,
    ...(message.href ? { click: message.href } : {}),
  };
}

/** The one notification path. Returns null when nothing is configured. */
export async function notifyReady(
  message: ReadyMessage,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true } | { ok: false; failure: NotifyFailure } | null> {
  const target = readNotifyTarget();
  if (!target) return null;
  return sendWebhook(target.url, readyPayload(message), fetchImpl);
}