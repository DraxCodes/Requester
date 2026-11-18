import { hash as argonHash, verify as argonVerify } from "@node-rs/argon2";

/**
 * Password hashing lives in exactly one module so the auth library and the
 * first-admin bootstrap cannot drift apart. Argon2id, OWASP's floor parameters.
 */
const OPTIONS = {
  memoryCost: 19456, // 19 MiB
  timeCost: 2,
  parallelism: 1,
} as const;

export const MIN_PASSWORD_LENGTH = 10;

export function hashPassword(password: string): Promise<string> {
  return argonHash(password, OPTIONS);
}

export function verifyPassword(hash: string, password: string): Promise<boolean> {
  return argonVerify(hash, password, OPTIONS).catch(() => false);
}

export function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  if (password.length > 256) return "That password is too long.";
  return null;
}