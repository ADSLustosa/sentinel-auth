import { describe, expect, it } from "vitest";
import { checkPasswordPolicy } from "../src/auth/password-policy.ts";

describe("password policy", () => {
  it("requires at least 15 code points", () => {
    expect(checkPasswordPolicy("a".repeat(14))).toEqual({
      ok: false,
      reason: "too_short",
    });
    expect(checkPasswordPolicy("a".repeat(15))).toEqual({
      ok: true,
      password: "a".repeat(15),
    });
  });

  it("accepts up to 128 code points", () => {
    expect(checkPasswordPolicy("a".repeat(128)).ok).toBe(true);
    expect(checkPasswordPolicy("a".repeat(129))).toEqual({
      ok: false,
      reason: "too_long",
    });
  });

  it("counts code points, not UTF-16 units", () => {
    // U+1F600 (😀) ocupa 2 unidades UTF-16: 14 emojis têm .length 28.
    expect(checkPasswordPolicy("\u{1F600}".repeat(14)).ok).toBe(false);
    expect(checkPasswordPolicy("\u{1F600}".repeat(15)).ok).toBe(true);
  });

  it("normalizes to NFKC before measuring", () => {
    // "e" + acento combinante (U+0301): 30 code points que viram 15 "é" (U+00E9).
    expect(checkPasswordPolicy("e\u0301".repeat(15))).toEqual({
      ok: true,
      password: "\u00e9".repeat(15),
    });
    // A ligadura U+FB01 (ﬁ) vira "fi": 14 code points que viram 15.
    expect(checkPasswordPolicy(`${"a".repeat(13)}\ufb01`)).toEqual({
      ok: true,
      password: `${"a".repeat(13)}fi`,
    });
  });

  it("keeps spaces as typed", () => {
    const passphrase = "  correct horse battery staple  ";

    expect(checkPasswordPolicy(passphrase)).toEqual({
      ok: true,
      password: passphrase,
    });
  });
});
