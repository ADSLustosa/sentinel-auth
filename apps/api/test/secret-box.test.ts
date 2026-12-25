import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { SecretBox } from "../src/mfa/secret-box.ts";

const key = randomBytes(32);

describe("secret box (AES-256-GCM)", () => {
  it("opens what it seals, for the same context", () => {
    const box = new SecretBox(key);
    const sealed = box.seal(Buffer.from("totp secret"), "user-1");
    expect(sealed).toMatch(
      /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/,
    );
    expect(box.open(sealed, "user-1").toString()).toBe("totp secret");
  });

  it("uses a new nonce for every seal", () => {
    const box = new SecretBox(key);
    const plain = Buffer.from("same");
    expect(box.seal(plain, "user-1")).not.toBe(box.seal(plain, "user-1"));
  });

  it("refuses to open a value sealed for another user", () => {
    const box = new SecretBox(key);
    const sealed = box.seal(Buffer.from("totp secret"), "user-1");
    expect(() => box.open(sealed, "user-2")).toThrow();
  });

  it("refuses tampered values and values sealed with another key", () => {
    const box = new SecretBox(key);
    const sealed = box.seal(Buffer.from("totp secret"), "user-1");
    const [version, nonce, body, tag] = sealed.split(".");
    const flipped = `${body?.[0] === "A" ? "B" : "A"}${body?.slice(1)}`;
    expect(() =>
      box.open([version, nonce, flipped, tag].join("."), "user-1"),
    ).toThrow();
    expect(() =>
      new SecretBox(randomBytes(32)).open(sealed, "user-1"),
    ).toThrow();
    expect(() => box.open("v2.a.b.c", "user-1")).toThrow(/format/);
  });

  it("requires a 32-byte key", () => {
    expect(() => new SecretBox(randomBytes(16))).toThrow(/32 bytes/);
  });
});
