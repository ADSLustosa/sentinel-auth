import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestApp } from "./support/test-app.ts";

// O startTestApp aponta o Valkey para a porta 1, onde nada escuta: sem os
// contadores, o limite de tentativas não pode ser conferido.
describe("sign-in without a reachable Valkey", () => {
  let app: NestFastifyApplication | undefined;

  beforeAll(async () => {
    app = await startTestApp();
  });

  afterAll(async () => {
    await app?.close();
  });

  it("answers 503 instead of skipping the rate limit (fail closed)", async () => {
    const response = await app?.inject({
      method: "POST",
      url: "/auth/sign-in",
      payload: {
        email: "alice@example.com",
        password: "fake_password-".repeat(2),
      },
    });

    expect(response?.statusCode).toBe(503);
    expect(response?.json()).toEqual({ error: "rate_limit_unavailable" });
  });
});
