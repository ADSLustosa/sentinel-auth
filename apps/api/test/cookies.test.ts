import { describe, expect, it } from "vitest";
import {
  clearedSessionCookie,
  readCookie,
  SESSION_COOKIE,
  sessionCookie,
} from "../src/auth/cookies.ts";

const token = "fake_token-".repeat(4);

describe("readCookie", () => {
  it("finds the named cookie among others, with or without spaces", () => {
    expect(
      readCookie(`a=1; ${SESSION_COOKIE}=${token}; b=2`, SESSION_COOKIE),
    ).toBe(token);
    expect(
      readCookie(`a=1;${SESSION_COOKIE}=${token};b=2`, SESSION_COOKIE),
    ).toBe(token);
  });

  it("returns undefined when the header or the cookie is missing", () => {
    expect(readCookie(undefined, SESSION_COOKIE)).toBeUndefined();
    expect(readCookie("", SESSION_COOKIE)).toBeUndefined();
    expect(readCookie("a=1; b=2", SESSION_COOKIE)).toBeUndefined();
  });

  it("matches the whole name, not a prefix or a suffix", () => {
    expect(readCookie(`x${SESSION_COOKIE}=1`, SESSION_COOKIE)).toBeUndefined();
    expect(readCookie(`${SESSION_COOKIE}2=1`, SESSION_COOKIE)).toBeUndefined();
  });

  it("accepts no value when the cookie appears twice", () => {
    expect(
      readCookie(
        `${SESSION_COOKIE}=one; ${SESSION_COOKIE}=two`,
        SESSION_COOKIE,
      ),
    ).toBeUndefined();
  });

  it("ignores malformed parts and keeps an equals sign inside the value", () => {
    expect(readCookie(`junk; ${SESSION_COOKIE}=a=b; ;`, SESSION_COOKIE)).toBe(
      "a=b",
    );
  });
});

describe("session Set-Cookie", () => {
  it("sends the token with the __Host- attributes and no expiry", () => {
    expect(sessionCookie(token)).toBe(
      `__Host-session=${token}; Path=/; Secure; HttpOnly; SameSite=Strict`,
    );
  });

  it("refuses a token that could inject attributes or headers", () => {
    for (const bad of [
      "abc; Domain=evil.example",
      "abc\r\nSet-Cookie: x=1",
      "",
    ]) {
      expect(() => sessionCookie(bad)).toThrow(
        "Session token must be base64url",
      );
    }
  });

  it("clears the cookie with an empty value and Max-Age=0", () => {
    expect(clearedSessionCookie()).toBe(
      "__Host-session=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0",
    );
  });
});
