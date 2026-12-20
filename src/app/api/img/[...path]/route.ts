import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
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
 *
 * Validated responses are cached on disk under a SHA-256 hash of the canonical
 * upstream URL, capped by file count and total bytes with oldest-mtime eviction.
 * The cache sits beside the SQLite database (with an OS tmpdir fallback for
 * read-only filesystems) and is strictly best-effort.
 */

export const dynamic = "force-dynamic";

const MAX_BYTES = 8_000_000;
const MAX_CACHE_FILES = 500;
const MAX_CACHE_BYTES = 60 * 1024 * 1024;
const STALE_TMP_MS = 60_000;

type CacheMeta = {
  contentType: string;
  size: number;
};

let resolvedDirKey: string | null = null;
let resolvedDirValue: string | null = null;

function primaryCacheDir(): string {
  return path.join(path.dirname(path.resolve(/*turbopackIgnore: true*/ process.env.DATABASE_PATH || "./data/requester.db")), "img-cache");
}

function fallbackCacheDir(): string {
  return path.join(tmpdir(), "requester-img-cache");
}

async function ensureWritableDir(dir: string): Promise<boolean> {
  try {
    await mkdir(dir, { recursive: true });
    await access(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

async function getCacheDir(): Promise<string | null> {
  const primary = primaryCacheDir();
  if (resolvedDirKey === primary && resolvedDirValue) return resolvedDirValue;

  if (await ensureWritableDir(primary)) {
    resolvedDirKey = primary;
    resolvedDirValue = primary;
    return primary;
  }

  const fallback = fallbackCacheDir();
  if (await ensureWritableDir(fallback)) {
    resolvedDirKey = primary;
    resolvedDirValue = fallback;
    return fallback;
  }

  return null;
}

function cacheKeyFor(upstream: string): string {
  return createHash("sha256").update(upstream).digest("hex");
}

function imageHeaders(contentType: string, size: number): HeadersInit {
  return {
    "content-type": contentType,
    // TMDB file paths are content hashes: a different image is a different
    // path, so a year-long immutable cache is what makes the proxy a
    // first-visit cost rather than a per-render one. `private`, because the
    // route is session-gated: a shared cache serving it would undo that.
    "cache-control": "private, max-age=31536000, immutable",
    "content-length": String(size),
    "x-content-type-options": "nosniff",
  };
}

function isValidMeta(value: unknown): value is CacheMeta {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.contentType === "string" &&
    record.contentType.toLowerCase().startsWith("image/") &&
    typeof record.size === "number" &&
    Number.isInteger(record.size) &&
    record.size > 0 &&
    record.size <= MAX_BYTES
  );
}

async function readCacheEntry(
  upstream: string,
  method: "GET" | "HEAD",
): Promise<{ meta: CacheMeta; body: Uint8Array<ArrayBuffer> | null } | null> {
  const dir = await getCacheDir();
  if (!dir) return null;

  const key = cacheKeyFor(upstream);
  const imgPath = path.join(dir, `${key}.img`);
  const metaPath = path.join(dir, `${key}.json`);

  try {
    const rawMeta = await readFile(metaPath, "utf8");
    const parsed: unknown = JSON.parse(rawMeta);
    if (!isValidMeta(parsed)) return null;

    if (method === "HEAD") {
      const info = await stat(imgPath);
      if (info.size !== parsed.size) return null;
      return { meta: parsed, body: null };
    }

    const bytes = await readFile(imgPath);
    if (bytes.byteLength !== parsed.size) return null;
    const body = new Uint8Array(bytes.byteLength);
    body.set(bytes);
    return { meta: parsed, body };
  } catch {
    return null;
  }
}

async function evictCache(dir: string, keepKey: string): Promise<void> {
  try {
    const names = await readdir(dir);
    const now = Date.now();
    const entries: Array<{ key: string; imgPath: string; size: number; mtimeMs: number }> = [];
    let totalBytes = 0;

    for (const name of names) {
      if (name.endsWith(".tmp")) {
        const tmpPath = path.join(dir, name);
        try {
          const info = await stat(tmpPath);
          if (now - info.mtimeMs > STALE_TMP_MS) {
            await unlink(tmpPath).catch(() => {});
          }
        } catch {
          // Concurrent removal; ignore.
        }
        continue;
      }

      if (!name.endsWith(".img")) continue;
      const imgPath = path.join(dir, name);
      try {
        const info = await stat(imgPath);
        totalBytes += info.size;
        entries.push({
          key: name.slice(0, -4),
          imgPath,
          size: info.size,
          mtimeMs: info.mtimeMs,
        });
      } catch {
        // Concurrent removal; ignore.
      }
    }

    if (entries.length <= MAX_CACHE_FILES && totalBytes <= MAX_CACHE_BYTES) return;

    entries.sort((a, b) => a.mtimeMs - b.mtimeMs || a.key.localeCompare(b.key));
    let count = entries.length;

    for (const entry of entries) {
      if (count <= MAX_CACHE_FILES && totalBytes <= MAX_CACHE_BYTES) break;
      if (entry.key === keepKey) continue;
      await unlink(entry.imgPath).catch(() => {});
      await unlink(path.join(dir, `${entry.key}.json`)).catch(() => {});
      count -= 1;
      totalBytes -= entry.size;
    }
  } catch {
    // Eviction is best-effort.
  }
}

function isWritePermissionError(error: unknown): boolean {
  const code = error && typeof error === "object" ? (error as { code?: unknown }).code : null;
  return code === "EACCES" || code === "EROFS" || code === "EPERM";
}

async function writeCacheFiles(dir: string, key: string, meta: CacheMeta, body: Uint8Array): Promise<void> {
  const nonce = randomUUID();
  const imgTmp = path.join(dir, `${key}.${nonce}.img.tmp`);
  const metaTmp = path.join(dir, `${key}.${nonce}.json.tmp`);
  const imgPath = path.join(dir, `${key}.img`);
  const metaPath = path.join(dir, `${key}.json`);

  try {
    await mkdir(dir, { recursive: true });
    await writeFile(imgTmp, body);
    await rename(imgTmp, imgPath);
    await writeFile(metaTmp, JSON.stringify(meta), "utf8");
    await rename(metaTmp, metaPath);
  } catch (error) {
    await unlink(imgTmp).catch(() => {});
    await unlink(metaTmp).catch(() => {});
    throw error;
  }

  await evictCache(dir, key);
}

async function writeCacheEntry(upstream: string, contentType: string, body: Uint8Array): Promise<void> {
  const dir = await getCacheDir();
  if (!dir) return;

  const key = cacheKeyFor(upstream);
  const meta: CacheMeta = { contentType, size: body.byteLength };

  try {
    await writeCacheFiles(dir, key, meta, body);
  } catch (error) {
    const fallback = fallbackCacheDir();
    if (isWritePermissionError(error) && dir !== fallback && (await ensureWritableDir(fallback))) {
      resolvedDirKey = primaryCacheDir();
      resolvedDirValue = fallback;
      await writeCacheFiles(fallback, key, meta, body).catch(() => {});
    }
  }
}

function reject(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

async function handleImageRequest(
  method: "GET" | "HEAD",
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  // 404, not 401: an unauthenticated caller learns nothing about what exists here.
  const current = await getSessionUser();
  if (!current) return reject(404, "Not found");

  const { path: segments } = await context.params;
  const upstream = tmdbImageUrl(segments ?? []);
  if (!upstream) return reject(400, "Only TMDB images are served from here.");

  const cached = await readCacheEntry(upstream, method);
  if (cached) {
    return new Response(method === "HEAD" ? null : cached.body, {
      headers: imageHeaders(cached.meta.contentType, cached.meta.size),
    });
  }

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

  await writeCacheEntry(upstream, contentType, body);

  return new Response(method === "HEAD" ? null : body, {
    headers: imageHeaders(contentType, totalBytes),
  });
}

export async function GET(_request: Request, context: { params: Promise<{ path: string[] }> }) {
  return handleImageRequest("GET", context);
}

export async function HEAD(_request: Request, context: { params: Promise<{ path: string[] }> }) {
  return handleImageRequest("HEAD", context);
}