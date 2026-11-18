import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, maskSecret, safeEqual, sha256 } from "@/server/crypto";

describe("secret encryption", () => {
  it("round-trips a key", () => {
    const key = "0123456789abcdef0123456789abcdef";
    expect(decryptSecret(encryptSecret(key))).toBe(key);
  });

  it("produces different ciphertext each time", () => {
    const first = encryptSecret("same-plaintext");
    const second = encryptSecret("same-plaintext");
    expect(first).not.toBe(second);
  });

  it("never contains the plaintext", () => {
    const plaintext = "radarr-key-DO-NOT-LEAK";
    expect(encryptSecret(plaintext)).not.toContain("DO-NOT-LEAK");
  });

  it("rejects a tampered payload", () => {
    const payload = encryptSecret("value");
    const parts = payload.split(".");
    const tampered = [...parts.slice(0, 3), Buffer.from("tampered").toString("base64")].join(".");
    expect(() => decryptSecret(tampered)).toThrow();
  });

  it("rejects a payload encrypted under a different key", () => {
    const payload = encryptSecret("value", "key-one-0123456789abcdef0123456789ab");
    expect(() => decryptSecret(payload, "key-two-0123456789abcdef0123456789ab")).toThrow();
  });
});

describe("maskSecret", () => {
  it("shows only the last four characters", () => {
    expect(maskSecret("abcdef123456")).toBe("••••3456");
  });

  it("does not reveal short values", () => {
    expect(maskSecret("abcd")).toBe("••••");
    expect(maskSecret("")).toBe("not set");
    expect(maskSecret(null)).toBe("not set");
  });
});

describe("safeEqual", () => {
  it("compares equal values", () => {
    expect(safeEqual("token", "token")).toBe(true);
  });

  it("rejects different values and different lengths", () => {
    expect(safeEqual("token", "tokem")).toBe(false);
    expect(safeEqual("token", "token-longer")).toBe(false);
  });
});

describe("sha256", () => {
  it("is stable and not reversible-looking", () => {
    expect(sha256("abc")).toBe(sha256("abc"));
    expect(sha256("abc")).not.toContain("abc");
  });
});