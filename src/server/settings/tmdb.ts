import { decryptSecret, encryptSecret, maskSecret } from "@/server/crypto";
import { clearRowSnapshots } from "@/server/metadata/cache";
import type { TmdbCredential, TmdbCredentialKind } from "@/server/metadata/types";
import { readSetting, writeSetting } from "./store";

/**
 * The TMDB credential.
 *
 * Normal home: `app_setting`, encrypted with `ENCRYPTION_KEY` exactly like an
 * integration key. Fallback: `TMDB_API_KEY` in the environment, which is what a
 * seed or a capture run uses when nobody is signed in to paste one. The two
 * credential shapes TMDB hands out are both accepted and told apart here, not
 * guessed at call time.
 */

export const TMDB_CREDENTIAL_KEY = "tmdb.credential";

// v4 read access tokens are JWTs. Every TMDB one we have seen starts `eyJ`
// (the base64url of `{"alg"`), so the header segment is the honest signal.
const JWT = /^eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
// v3 API keys are 32 hexadecimal characters.
const V3_KEY = /^[0-9a-f]{32}$/i;

let warnedUnreadable = false;

export function detectCredentialShape(value: string): TmdbCredentialKind | null {
  const trimmed = value.trim();
  if (JWT.test(trimmed)) return "bearer";
  if (V3_KEY.test(trimmed)) return "key";
  return null;
}

export function credentialLabel(kind: TmdbCredentialKind): string {
  return kind === "bearer" ? "v4 read access token" : "v3 API key";
}

/**
 * Decrypts the stored credential, or falls back to the environment. Returns
 * null when neither is present — which is a normal first-run state, not an
 * error.
 */
export function readTmdbCredential(): TmdbCredential | null {
  const stored = readSetting(TMDB_CREDENTIAL_KEY);

  if (stored) {
    try {
      const value = decryptSecret(stored).trim();
      const kind = detectCredentialShape(value);
      if (kind) return { value, kind, source: "settings" };
    } catch {
      // A changed ENCRYPTION_KEY makes the row unreadable. Say so once in the
      // log without the ciphertext, then let the environment fallback serve.
      if (!warnedUnreadable) {
        warnedUnreadable = true;
        process.stderr.write(
          "[requester] the stored TMDB credential cannot be decrypted with the current ENCRYPTION_KEY; paste it again in Integrations.\n",
        );
      }
    }
  }

  const fromEnv = process.env.TMDB_API_KEY?.trim();
  if (fromEnv) {
    const kind = detectCredentialShape(fromEnv);
    if (kind) return { value: fromEnv, kind, source: "environment" };
  }

  return null;
}

export type TmdbCredentialSummary = {
  configured: boolean;
  kind: TmdbCredentialKind | null;
  kindLabel: string | null;
  masked: string;
  source: "settings" | "environment" | null;
};

/** The only shape a credential may take on its way to a browser. */
export function getTmdbCredentialSummary(): TmdbCredentialSummary {
  const current = readTmdbCredential();
  if (!current) {
    return { configured: false, kind: null, kindLabel: null, masked: "not set", source: null };
  }
  return {
    configured: true,
    kind: current.kind,
    kindLabel: credentialLabel(current.kind),
    masked: maskSecret(current.value),
    source: current.source,
  };
}

export type SaveTmdbResult = { ok: true } | { ok: false; error: string };

export function saveTmdbCredential(raw: string): SaveTmdbResult {
  const value = raw.trim();
  if (!value) return { ok: false, error: "Paste a TMDB key, or leave the field blank to keep the current one." };

  const kind = detectCredentialShape(value);
  if (!kind) {
    return {
      ok: false,
      error:
        "That does not look like a TMDB credential. A v4 read access token starts with “eyJ”; a v3 API key is 32 hexadecimal characters.",
    };
  }

  try {
    writeSetting(TMDB_CREDENTIAL_KEY, encryptSecret(value));
  } catch {
    return { ok: false, error: "Could not save the key. Check the container logs." };
  }

  // A new key means every list on screen may have been fetched by the old one.
  // Dropping the snapshots makes the next render fetch with the new credential
  // instead of showing the old lists until their TTL expires.
  clearRowSnapshots();
  return { ok: true };
}