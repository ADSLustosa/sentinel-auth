import { describe, expect, it } from "vitest";
import { decodeBase32, encodeBase32 } from "../src/mfa/base32.ts";
import {
  generateTotp,
  newTotpSecret,
  otpauthUri,
  TOTP_PERIOD_SECONDS,
  verifyTotp,
} from "../src/mfa/totp.ts";

// Segredo dos vetores do apêndice B da RFC 6238 (SHA-1): "12345678901234567890".
const rfcSecret = Buffer.from("12345678901234567890", "ascii");

describe("base32 (RFC 4648)", () => {
  it("matches the RFC 4648 test vectors, without padding", () => {
    expect(encodeBase32(Buffer.from(""))).toBe("");
    expect(encodeBase32(Buffer.from("f"))).toBe("MY");
    expect(encodeBase32(Buffer.from("fooba"))).toBe("MZXW6YTB");
    expect(encodeBase32(Buffer.from("foobar"))).toBe("MZXW6YTBOI");
  });

  it("decodes what it encodes, ignoring case, spaces and padding", () => {
    const bytes = Buffer.from([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    const text = encodeBase32(bytes);
    expect(decodeBase32(text)).toEqual(bytes);
    expect(decodeBase32(` ${text.toLowerCase()}== `)).toEqual(bytes);
  });

  it("rejects characters outside the alphabet", () => {
    expect(() => decodeBase32("MZXW1")).toThrow(/base32/);
  });
});

describe("TOTP (RFC 6238)", () => {
  it.each([
    [59, "94287082"],
    [1_111_111_109, "07081804"],
    [1_111_111_111, "14050471"],
    [1_234_567_890, "89005924"],
    [2_000_000_000, "69279037"],
    [20_000_000_000, "65353130"],
  ])("matches the RFC 6238 vector at T=%i", (seconds, code) => {
    const step = Math.floor(seconds / TOTP_PERIOD_SECONDS);
    expect(generateTotp(rfcSecret, step, 8)).toBe(code);
  });

  it("creates 20-byte random secrets", () => {
    const first = newTotpSecret();
    expect(first).toHaveLength(20);
    expect(newTotpSecret().equals(first)).toBe(false);
  });

  it("accepts the current step and one step of clock drift either way", () => {
    const now = 1_700_000_000_000;
    const step = Math.floor(now / 1000 / TOTP_PERIOD_SECONDS);
    for (const drift of [-1, 0, 1]) {
      const code = generateTotp(rfcSecret, step + drift);
      expect(verifyTotp(rfcSecret, code, now)).toBe(step + drift);
    }
  });

  it("rejects codes two steps away, malformed codes and wrong lengths", () => {
    const now = 1_700_000_000_000;
    const step = Math.floor(now / 1000 / TOTP_PERIOD_SECONDS);
    expect(verifyTotp(rfcSecret, generateTotp(rfcSecret, step + 2), now)).toBe(
      null,
    );
    expect(verifyTotp(rfcSecret, "12345a", now)).toBe(null);
    expect(verifyTotp(rfcSecret, "12345", now)).toBe(null);
    expect(verifyTotp(rfcSecret, "1234567", now)).toBe(null);
  });

  it("builds an otpauth URI with the issuer and the account, escaped", () => {
    const uri = otpauthUri({
      issuer: "sentinel-auth",
      account: "alice+mfa@example.com",
      secret: rfcSecret,
    });
    expect(uri).toBe(
      "otpauth://totp/sentinel-auth:alice%2Bmfa%40example.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=sentinel-auth&algorithm=SHA1&digits=6&period=30",
    );
  });
});
