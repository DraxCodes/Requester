import { getSessionUser } from "@/server/auth/session";
import { tmdbImageUrl } from "@/lib/poster";

/**
 * The app-owned image proxy.
 *
 * The allowlist is the whole security story: this route accepts four path
 * segments that reconstruct a TMDB image URL and rejects everything else before
 * a socket is opened. It never accepts a URL, so there is no host to confuse,
 * and redirects are refused so an upstream 302 cannot walk the request
 * somewhere else. See `src/lib/poster.ts` for the check itself.
 *
 * It also requires a session. Without one, a public install is an open TMDB
 * image relay: the origin is fixed, so it is not SSRF, but every anonymous
 * request spends the instance's bandwidth. The response is `private` for the
 * same reason — a shared cache must not hand a poster to someone who has not
 * signed in, which would make the check decorative.
 */

export const dynamic = "force-dynamic";

const MAX_BYTES = 8_000_000;

function reject(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

export async function GET(_request: Request, context: { params: Promise<{ path: string[] }> }) {
  // 404, not 401: an unauthenticated caller learns nothing about what exists here.
  const current = await getSessionUser();
  if (!current) return reject(404, "Not found");

  const { path } = await context.params;
  const upstream = tmdbImageUrl(path ?? []);
  if (!upstream) return reject(400, "Only TMDB images are served from here.");

  let response: Response;
  try {
    response = await fetch(upstream, {
      headers: { accept: "image/*" },
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
  } catch {
    return reject(502, "The image source did not answer.");
  }

  if (!response.ok) {
    return reject(response.status === 404 ? 404 : 502, "The image is not available.");
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("image/")) {
    await response.body?.cancel().catch(() => {});
    return reject(502, "The image source did not return an image.");
  }

  const declaredLength = response.headers.get("content-length");
  if (declaredLength !== null) {
    const parsedLength = Number(declaredLength);
    if (Number.isFinite(parsedLength) && parsedLength > MAX_BYTES) {
      await response.body?.cancel().catch(() => {});
      return reject(502, "The image is not available.");
    }
  }

  if (!response.body) {
    return reject(502, "The image is not available.");
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_BYTES) {
        await reader.cancel().catch(() => {});
        return reject(502, "The image is not available.");
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => {});
    return reject(502, "The image source did not answer.");
  } finally {
    reader.releaseLock();
  }

  if (totalBytes === 0) {
    return reject(502, "The image is not available.");
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new Response(body, {
    headers: {
      "content-type": contentType,
      // TMDB file paths are content hashes: a different image is a different
      // path, so a year-long immutable cache is what makes the proxy a
      // first-visit cost rather than a per-render one. `private`, because the
      // route is session-gated: a shared cache serving it would undo that.
      "cache-control": "private, max-age=31536000, immutable",
      "content-length": String(totalBytes),
      "x-content-type-options": "nosniff",
    },
  });
}