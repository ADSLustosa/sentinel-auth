import { describe, expect, it } from "vitest";
import {
  hashRecoveryCode,
  newRecoveryCodes,
  normalizeRecoveryCode,
  RECOVERY_CODE_COUNT,
} from "../src/mfa/recovery-codes.ts";

describe("recovery codes", () => {
  it("creates 10 distinct codes in the xxxxx-xxxxx format", () => {
    const codes = newRecoveryCodes();
    expect(codes).toHaveLength(RECOVERY_CODE_COUNT);
    expect(new Set(codes).size).toBe(RECOVERY_CODE_COUNT);
    for (const code of codes) {
      expect(code).toMatch(/^[a-z2-7]{5}-[a-z2-7]{5}$/);
    }
  });

  it("normalizes what the user types: case, spaces and the dash", () => {
    expect(normalizeRecoveryCode(" ABCDE-fghij ")).toBe("abcdefghij");
    expect(normalizeRecoveryCode("abcde fghij")).toBe("abcdefghij");
    expect(normalizeRecoveryCode("abcdefghij")).toBe("abcdefghij");
  });

  it("rejects input that cannot be a recovery code", () => {
    expect(normalizeRecoveryCode("abcde-fghi")).toBe(null);
    expect(normalizeRecoveryCode("abcde-fghi1")).toBe(null);
    expect(normalizeRecoveryCode("123456")).toBe(null);
  });

  it("stores a SHA-256 digest, the same for any typing of the code", () => {
    const digest = hashRecoveryCode("abcdefghij");
    expect(digest).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hashRecoveryCode("abcdefghij")).toBe(digest);
    expect(hashRecoveryCode("abcdefghik")).not.toBe(digest);
  });
});
