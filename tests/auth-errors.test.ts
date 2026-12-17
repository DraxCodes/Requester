import { describe, expect, it } from "vitest";
import {
  authErrorCode,
  authErrorMessage,
  isInvalidOrigin,
  isRateLimited,
} from "../src/server/auth/errors";
import { LOGIN_RATE_LIMIT_MESSAGE } from "../src/server/auth/rate-limit";

/** The shape Better Auth throws: APIError with a JSON body. */
function apiError(status: number, code: string, message: string) {
  return Object.assign(new Error(message), { status, body: { code, message } });
}

describe("authErrorMessage", () => {
  it("names an origin rejection instead of blaming the password", () => {
    const message = authErrorMessage(apiError(403, "INVALID_ORIGIN", "Invalid origin"));
    expect(message).toContain("not allowed to sign in");
    expect(message).not.toContain("do not match");
  });

  it("offers the actual remedy, not a return to the address that just failed", () => {
    const message = authErrorMessage(apiError(403, "INVALID_ORIGIN", "Invalid origin"));
    expect(message).toContain("TRUSTED_ORIGINS");
    expect(message).toContain("server log");
  });

  it("maps rate-limit errors to a clear wait message", () => {
    expect(authErrorMessage(apiError(429, "TOO_MANY_REQUESTS", "Too many requests"))).toBe(
      LOGIN_RATE_LIMIT_MESSAGE,
    );
    expect(isRateLimited(apiError(429, "TOO_MANY_REQUESTS", "Too many requests"))).toBe(true);
    expect(isRateLimited(Object.assign(new Error("limit"), { status: 429 }))).toBe(true);
  });

  it("keeps one message for bad credentials, so accounts cannot be enumerated", () => {
    expect(authErrorMessage(apiError(401, "INVALID_EMAIL_OR_PASSWORD", "Invalid email or password"))).toBe(
      "That email and password do not match.",
    );
    expect(authErrorMessage(apiError(401, "USER_NOT_FOUND", "User not found"))).toBe(
      "That email and password do not match.",
    );
    expect(authErrorMessage(new Error("network down"))).toBe("That email and password do not match.");
    expect(authErrorMessage(null)).toBe("That email and password do not match.");
  });
});

describe("authErrorCode", () => {
  it("reads the code off the body", () => {
    expect(authErrorCode(apiError(403, "INVALID_ORIGIN", "Invalid origin"))).toBe("INVALID_ORIGIN");
  });

  it("is undefined when there is no body, no code, or a non-string code", () => {
    expect(authErrorCode(new Error("plain"))).toBeUndefined();
    expect(authErrorCode({ body: {} })).toBeUndefined();
    expect(authErrorCode({ body: { code: 403 } })).toBeUndefined();
    expect(authErrorCode(undefined)).toBeUndefined();
  });
});

describe("isInvalidOrigin", () => {
  it("matches only INVALID_ORIGIN", () => {
    expect(isInvalidOrigin(apiError(403, "INVALID_ORIGIN", "Invalid origin"))).toBe(true);
    expect(isInvalidOrigin(apiError(403, "MISSING_OR_NULL_ORIGIN", "Missing or null Origin"))).toBe(false);
  });
});