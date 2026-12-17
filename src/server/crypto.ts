import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { loadEnv } from "@/server/env";

/**
 * AES-256-GCM for third-party API keys stored in SQLite.
 *
 * The point is narrow: a stolen `requester.db` must not be a set of live Radarr,
 * Sonarr and TMDB credentials. Losing ENCRYPTION_KEY bricks these rows; that is
 * the accepted cost and it is documented in docs/ops.
 *
 * Format: v1.<iv-b64>.<tag-b64>.<ciphertext-b64>, so a future scheme can be
 * distinguished without guessing.
 */

const PREFIX = "v1";
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

function keyFromSecret(secret: string): Buffer {
  // Derive a stable 32-byte key from whatever length the operator supplied.
  return createHash("sha256").update(secret, "utf8").digest();
}

export function encryptSecret(plaintext: string, secret = loadEnv().encryptionKey): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", keyFromSecret(secret), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [PREFIX, iv.toString("base64"), tag.toString("base64"), ciphertext.toString("base64")].join(".");
}

export function decryptSecret(payload: string, secret = loadEnv().encryptionKey): string {
  const parts = payload.split(".");
  if (parts.length !== 4 || parts[0] !== PREFIX) {
    throw new Error("Unrecognised secret format.");
  }
  const [, ivB64, tagB64, dataB64] = parts as [string, string, string, string];
  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  if (iv.length !== IV_BYTES || tag.length !== AUTH_TAG_BYTES) {
    throw new Error("Unrecognised secret format.");
  }
  const decipher = createDecipheriv("aes-256-gcm", keyFromSecret(secret), iv, {
    authTagLength: AUTH_TAG_BYTES,
  });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8");
}

/** Only ever show this to a client. Never send the plaintext. */
export function maskSecret(plaintext: string | null | undefined): string {
  if (!plaintext) return "not set";
  if (plaintext.length <= 4) return "••••";
  return `••••${plaintext.slice(-4)}`;
}

export function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Constant-time comparison for tokens that must not leak length or content by timing. */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}