import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";

describe("security headers", () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createApp({ logger: false });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("sends the hardened defaults on every response", async () => {
    const { headers } = await app.inject({ method: "GET", url: "/health" });

    expect(headers).toMatchObject({
      "x-content-type-options": "nosniff",
      "x-frame-options": "SAMEORIGIN",
      "referrer-policy": "no-referrer",
      "strict-transport-security": "max-age=31536000; includeSubDomains",
      "cross-origin-opener-policy": "same-origin",
      "cross-origin-resource-policy": "same-origin",
    });
    expect(headers["content-security-policy"]).toContain("default-src 'self'");
    expect(headers).not.toHaveProperty("x-powered-by");
  });

  it("also protects the responses of unknown routes", async () => {
    const { statusCode, headers } = await app.inject({
      method: "GET",
      url: "/does-not-exist",
    });

    expect(statusCode).toBe(404);
    expect(headers["x-content-type-options"]).toBe("nosniff");
  });
});
