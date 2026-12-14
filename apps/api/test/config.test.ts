import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/config.ts";

describe("loadConfig", () => {
  it("applies safe defaults when nothing is set", () => {
    expect(loadConfig({})).toEqual({
      NODE_ENV: "development",
      HOST: "127.0.0.1",
      PORT: 3000,
    });
  });

  it("reads and converts values from the environment", () => {
    const env = { NODE_ENV: "production", HOST: "0.0.0.0", PORT: "8080" };

    expect(loadConfig(env)).toEqual({
      NODE_ENV: "production",
      HOST: "0.0.0.0",
      PORT: 8080,
    });
  });

  it.each([
    ["PORT", "abc"],
    ["PORT", "0"],
    ["PORT", "70000"],
    ["PORT", "80.5"],
    ["HOST", "not-an-ip"],
    ["NODE_ENV", "prodution"],
  ])("rejects %s=%s", (key, value) => {
    expect(() => loadConfig({ [key]: value })).toThrow(/Invalid configuration/);
  });

  it("names the variable without echoing the rejected value", () => {
    const secretLike = "s3cr3t-value-123";
    let message = "";

    try {
      loadConfig({ PORT: secretLike });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }

    expect(message).toContain("PORT");
    expect(message).not.toContain(secretLike);
  });
});
