import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/config.ts";

const databaseUrl =
  "postgresql://sentinel:test-password@127.0.0.1:5432/sentinel_auth";
const valid = { DATABASE_URL: databaseUrl };

function errorMessage(env: Record<string, string>): string {
  try {
    loadConfig(env);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "";
}

describe("loadConfig", () => {
  it("applies safe defaults when only the required values are set", () => {
    expect(loadConfig(valid)).toEqual({
      NODE_ENV: "development",
      HOST: "127.0.0.1",
      PORT: 3000,
      DATABASE_URL: databaseUrl,
      PWNED_PASSWORDS_URL: "https://api.pwnedpasswords.com",
    });
  });

  it("reads and converts values from the environment", () => {
    const env = {
      ...valid,
      NODE_ENV: "production",
      HOST: "0.0.0.0",
      PORT: "8080",
      PWNED_PASSWORDS_URL: "http://127.0.0.1:8787/",
    };

    expect(loadConfig(env)).toEqual({
      NODE_ENV: "production",
      HOST: "0.0.0.0",
      PORT: 8080,
      DATABASE_URL: databaseUrl,
      PWNED_PASSWORDS_URL: "http://127.0.0.1:8787",
    });
  });

  it("requires DATABASE_URL, which has no default", () => {
    expect(errorMessage({})).toContain("DATABASE_URL");
  });

  it.each([
    ["PORT", "abc"],
    ["PORT", "0"],
    ["PORT", "70000"],
    ["PORT", "80.5"],
    ["HOST", "not-an-ip"],
    ["NODE_ENV", "prodution"],
    ["DATABASE_URL", "not-a-url"],
    ["DATABASE_URL", "mysql://sentinel:pw@127.0.0.1:3306/sentinel_auth"],
    ["DATABASE_URL", "https://example.com"],
    ["PWNED_PASSWORDS_URL", "not-a-url"],
    ["PWNED_PASSWORDS_URL", "ftp://127.0.0.1"],
    ["PWNED_PASSWORDS_URL", "http://api.pwnedpasswords.com"],
  ])("rejects %s=%s", (key, value) => {
    expect(() => loadConfig({ ...valid, [key]: value })).toThrow(
      /Invalid configuration/,
    );
  });

  it("names the variable without echoing the rejected value", () => {
    const secretLike = "s3cr3t-value-123";
    const message = errorMessage({ ...valid, PORT: secretLike });

    expect(message).toContain("PORT");
    expect(message).not.toContain(secretLike);
  });

  it("never echoes a rejected database URL, which carries a password", () => {
    const password = "s3cr3t-db-password";
    const message = errorMessage({
      DATABASE_URL: `mysql://sentinel:${password}@db.internal:3306/app`,
    });

    expect(message).toContain("DATABASE_URL");
    expect(message).not.toContain(password);
    expect(message).not.toContain("db.internal");
  });
});
