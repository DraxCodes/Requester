import { integrationLabel } from "@/lib/integration";
import { readIntegrationSecret, type IntegrationType } from "./integrations";
import { normalizeArrBaseUrl } from "./url";

/**
 * "Test connection", in the words a person would use.
 *
 * The result is a sentence, not an exception: an unreachable host, a rejected
 * key and a wrong port are three different problems and the screen has to say
 * which one it is. The API key never appears in a message.
 */

export type ConnectionResult = { ok: boolean; message: string };

export type ConnectionTestInput = {
  type: IntegrationType;
  baseUrl: string;
  /** Blank means "use the key already stored for this type". */
  secret?: string;
};

const TIMEOUT_MS = 5000;

export async function testIntegration(
  input: ConnectionTestInput,
  fetchImpl: typeof fetch = fetch,
): Promise<ConnectionResult> {
  const type = input.type;
  const name = integrationLabel(type);

  const url = normalizeArrBaseUrl(input.baseUrl);
  if (!url.ok) return { ok: false, message: url.error };

  const secret = input.secret?.trim() || readIntegrationSecret(type);
  if (!secret) return { ok: false, message: `Paste the ${name} API key first, then test again.` };

  let response: Response;
  try {
    response = await fetchImpl(`${url.value}/api/v3/system/status`, {
      headers: { "X-Api-Key": secret, accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    const reason = error instanceof Error ? error.name : "";
    if (reason === "TimeoutError" || reason === "AbortError") {
      return { ok: false, message: `${name} did not answer within ${TIMEOUT_MS / 1000} seconds. Is it running and reachable from this container?` };
    }
    return { ok: false, message: `Couldn't reach that address. Is ${name} running and on the same network?` };
  }

  if (response.ok) {
    const body = (await response.json().catch(() => null)) as { version?: unknown } | null;
    const version = typeof body?.version === "string" ? ` (v${body.version})` : "";
    return { ok: true, message: `${name} answered${version}. The API key works.` };
  }

  if (response.status === 401 || response.status === 403) {
    return { ok: false, message: `${name} rejected that API key. Copy it again from ${name} → Settings → General.` };
  }
  if (response.status === 404) {
    return { ok: false, message: `That address answered, but not with a ${name} API. Check the URL and port.` };
  }
  if (response.status >= 500) {
    return { ok: false, message: `${name} answered with a server error (${response.status}). Check its logs.` };
  }
  return { ok: false, message: `${name} answered with status ${response.status}.` };
}