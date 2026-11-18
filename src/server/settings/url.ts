export type UrlCheck = { ok: true; value: string } | { ok: false; error: string };

/**
 * An arr instance's base URL, normalised once so every caller builds the same
 * request. The address is admin-entered and deliberately may point at a LAN
 * host — that is what Radarr on a home network is — so this is not an allowlist.
 * The checks below are the ones that stop a URL carrying something else: a
 * scheme that is not HTTP, embedded credentials, a query, or a fragment.
 */
export function normalizeArrBaseUrl(raw: string): UrlCheck {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: "Enter the address, for example http://192.168.1.20:7878." };
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: "That is not a complete URL. Include http:// or https:// and the port.",
    };
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, error: "Only http:// and https:// addresses can be used." };
  }
  if (url.username || url.password) {
    return { ok: false, error: "Remove the username and password from the URL; use the API key field." };
  }
  if (url.search || url.hash) {
    return { ok: false, error: "Remove the ?query or #fragment from the address; only the host and path are used." };
  }

  const path = url.pathname.replace(/\/+$/, "");
  return { ok: true, value: `${url.protocol}//${url.host}${path}` };
}