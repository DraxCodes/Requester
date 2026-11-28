import type { UrlCheck } from "@/server/settings/url";

/**
 * A Plex or Jellyfin address, normalised once so every caller builds the same
 * request.
 *
 * The checks are the arr client's checks, with the credential named correctly:
 * a media server is allowed on the LAN, but a URL may not smuggle a username,
 * a query or a fragment into the request the server makes.
 */
export function normalizeMediaServerUrl(raw: string): UrlCheck {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: "Enter the address, for example http://192.168.1.20:32400." };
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
    return { ok: false, error: "Remove the username and password from the URL; use the token field." };
  }
  if (url.search || url.hash) {
    return {
      ok: false,
      error: "Remove the ?query or #fragment from the address; only the host and path are used.",
    };
  }

  const path = url.pathname.replace(/\/+$/, "");
  return { ok: true, value: `${url.protocol}//${url.host}${path}` };
}