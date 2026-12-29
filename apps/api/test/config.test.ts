import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/config.ts";

const databaseUrl =
  "postgresql://sentinel:test-password@127.0.0.1:5432/sentinel_auth";
const valkeyUrl = "redis://:test-password@127.0.0.1:6379";
const appOrigin = "http://localhost:5173";
// 32 bytes de exemplo, obviamente falsos.
const mfaKeyBytes = Buffer.alloc(32, 7);
const mfaKey = mfaKeyBytes.toString("base64");
const valid = {
  DATABASE_URL: databaseUrl,
  VALKEY_URL: valkeyUrl,
  APP_ORIGIN: appOrigin,
  MFA_ENCRYPTION_KEY: mfaKey,
};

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
      VALKEY_URL: valkeyUrl,
      APP_ORIGIN: appOrigin,
      PWNED_PASSWORDS_URL: "https://api.pwnedpasswords.com",
      MFA_ENCRYPTION_KEY: mfaKeyBytes,
      MFA_ISSUER: "sentinel-auth",
      ANOMALY_MODEL: "on",
      ANTHROPIC_MODEL: "claude-haiku-5-5",
      ANTHROPIC_BASE_URL: "https://api.anthropic.com",
    });
  });

  it("reads and converts values from the environment", () => {
    const env = {
      ...valid,
      NODE_ENV: "production",
      HOST: "0.0.0.0",
      PORT: "8080",
      PWNED_PASSWORDS_URL: "http://127.0.0.1:8787/",
      APP_ORIGIN: "https://app.example.com/",
      MFA_ISSUER: "Acme Login",
    };

    expect(loadConfig(env)).toEqual({
      NODE_ENV: "production",
      HOST: "0.0.0.0",
      PORT: 8080,
      DATABASE_URL: databaseUrl,
      VALKEY_URL: valkeyUrl,
      APP_ORIGIN: "https://app.example.com",
      PWNED_PASSWORDS_URL: "http://127.0.0.1:8787",
      MFA_ENCRYPTION_KEY: mfaKeyBytes,
      MFA_ISSUER: "Acme Login",
      ANOMALY_MODEL: "on",
      ANTHROPIC_MODEL: "claude-haiku-5-5",
      ANTHROPIC_BASE_URL: "https://api.anthropic.com",
    });
  });

  it("requires DATABASE_URL, which has no default", () => {
    expect(errorMessage({})).toContain("DATABASE_URL");
  });

  it("requires VALKEY_URL, which has no default", () => {
    expect(errorMessage({ DATABASE_URL: databaseUrl })).toContain("VALKEY_URL");
  });

  it("requires APP_ORIGIN, which has no default", () => {
    const { APP_ORIGIN: _omitted, ...withoutOrigin } = valid;

    expect(errorMessage(withoutOrigin)).toContain("APP_ORIGIN");
  });

  it("requires MFA_ENCRYPTION_KEY, which has no default", () => {
    const { MFA_ENCRYPTION_KEY: _omitted, ...withoutKey } = valid;

    expect(errorMessage(withoutKey)).toContain("MFA_ENCRYPTION_KEY");
  });

  it("never echoes the Anthropic API key", () => {
    const key = "fake_api_key-".repeat(4);
    const message = errorMessage({
      ...valid,
      ANTHROPIC_API_KEY: key,
      PORT: "abc",
    });

    expect(message).not.toContain(key);
  });

  it("never echoes a rejected MFA key", () => {
    const shortKey = Buffer.alloc(16, 9).toString("base64");
    const message = errorMessage({ ...valid, MFA_ENCRYPTION_KEY: shortKey });

    expect(message).toContain("MFA_ENCRYPTION_KEY");
    expect(message).not.toContain(shortKey);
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
    ["VALKEY_URL", "not-a-url"],
    ["VALKEY_URL", "http://127.0.0.1:6379"],
    ["VALKEY_URL", "postgresql://127.0.0.1:6379"],
    ["APP_ORIGIN", "not-a-url"],
    ["APP_ORIGIN", "ftp://localhost"],
    ["APP_ORIGIN", "http://app.example.com"],
    ["APP_ORIGIN", "https://app.example.com/login"],
    ["APP_ORIGIN", "https://app.example.com/?next=1"],
    ["MFA_ENCRYPTION_KEY", "not base64!"],
    ["MFA_ENCRYPTION_KEY", Buffer.alloc(31, 1).toString("base64")],
    ["MFA_ENCRYPTION_KEY", Buffer.alloc(33, 1).toString("base64")],
    ["MFA_ISSUER", ""],
    ["MFA_ISSUER", "a:b"],
    ["WEBAUTHN_RP_ID", "Example.com"],
    ["WEBAUTHN_RP_ID", "https://example.com"],
    ["WEBAUTHN_RP_ID", "example.com:443"],
    ["ANOMALY_MODEL", "yes"],
    ["ANTHROPIC_BASE_URL", "http://api.anthropic.com"],
    ["ANTHROPIC_MODEL", "Claude Model!"],
    ["TRUST_PROXY", "not-an-ip"],
    ["TRUST_PROXY", "10.0.0.0/33"],
    ["TRUST_PROXY", "10.0.0.0/8,"],
    ["METRICS_TOKEN", "too-short"],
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

  it("never echoes a rejected Valkey URL, which carries a password", () => {
    const password = "s3cr3t-valkey-password";
    const message = errorMessage({
      ...valid,
      VALKEY_URL: `http://:${password}@cache.internal:6379`,
    });

    expect(message).toContain("VALKEY_URL");
    expect(message).not.toContain(password);
    expect(message).not.toContain("cache.internal");
  });
});
