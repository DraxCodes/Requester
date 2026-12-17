import { integrationLabel } from "@/lib/integration";
import { listIntegrations, readIntegrationSecret, type IntegrationType } from "./integrations";
import { normalizeArrBaseUrl } from "./url";

/**
 * "Test connection", in the words a person would use.
 *
 * The result is a sentence, not an exception: an unreachable host, a rejected
 * key and a wrong port are three different problems and the screen has to say
 * which one it is. The API key never appears in a message.
 */

export type ConnectionResult = {
  ok: boolean;
  message: string;
  /** The version the app named, when it answered successfully. */
  version?: string | null;
  /**
   * Whether a request actually left the process. False for a bad URL or a key
   * that could not be read, so a caller cannot record "failed" for a check that
   * never ran.
   */
  attempted: boolean;
};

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
  if (!url.ok) return { ok: false, message: url.error, attempted: false };

  const trimmedSecret = input.secret?.trim() ?? "";
  let secret: string | null = trimmedSecret || null;
  if (!secret) {
    const stored = listIntegrations().find((row) => row.type === type) ?? null;
    if (stored && stored.baseUrl !== url.value) {
      return {
        ok: false,
        message: `Paste the ${name} API key for the new address, then test again.`,
        attempted: false,
      };
    }
    secret = stored ? readIntegrationSecret(type) : null;
  }
  if (!secret) {
    return { ok: false, message: `Paste the ${name} API key first, then test again.`, attempted: false };
  }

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
      return {
        ok: false,
        message: `${name} did not answer within ${TIMEOUT_MS / 1000} seconds. Is it running and reachable from this container?`,
        attempted: true,
      };
    }
    return {
      ok: false,
      message: `Couldn't reach that address. Is ${name} running and on the same network?`,
      attempted: true,
    };
  }

  if (response.ok) {
    const body = (await response.json().catch(() => null)) as { version?: unknown } | null;
    const version = typeof body?.version === "string" ? body.version : null;
    const named = version ? ` (v${version})` : "";
    return { ok: true, message: `${name} answered${named}. The API key works.`, version, attempted: true };
  }

  if (response.status === 401 || response.status === 403) {
    return {
      ok: false,
      message: `${name} rejected that API key. Copy it again from ${name} → Settings → General.`,
      attempted: true,
    };
  }
  if (response.status === 404) {
    return {
      ok: false,
      message: `That address answered, but not with a ${name} API. Check the URL and port.`,
      attempted: true,
    };
  }
  if (response.status >= 500) {
    return {
      ok: false,
      message: `${name} answered with a server error (${response.status}). Check its logs.`,
      attempted: true,
    };
  }
  return { ok: false, message: `${name} answered with status ${response.status}.`, attempted: true };
}