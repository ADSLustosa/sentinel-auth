import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestApp } from "./support/test-app.ts";

// Sem banco nem Valkey: a checagem roda antes das rotas. Uma senha curta faz o
// cadastro responder 400 sem tocar em nada; se a checagem barrar, vem 403.
const shortPassword = { email: "alice@example.com", password: "short" };

describe("Origin check on state-changing requests", () => {
  let app: NestFastifyApplication | undefined;

  // startTestApp configura APP_ORIGIN=http://localhost:5173.
  beforeAll(async () => {
    app = await startTestApp();
  });

  afterAll(async () => {
    await app?.close();
  });

  const signUp = (headers: Record<string, string>) =>
    app?.inject({
      method: "POST",
      url: "/auth/sign-up",
      payload: shortPassword,
      headers,
    });

  it.each([
    ["another site", { origin: "https://evil.example" }],
    ["another port of the same host", { origin: "http://localhost:5174" }],
    ["an opaque origin", { origin: "null" }],
    ["a cross-site fetch without Origin", { "sec-fetch-site": "cross-site" }],
    ["a same-site fetch without Origin", { "sec-fetch-site": "same-site" }],
  ])("answers 403 to a POST from %s", async (_case, headers) => {
    const response = await signUp(headers);

    expect(response?.statusCode).toBe(403);
    expect(response?.json()).toEqual({ error: "cross_origin_request" });
  });

  // Estes três já passam antes da checagem existir: provam que ela não barra
  // o próprio front-end nem clientes que não são navegadores.
  it.each([
    ["the app origin", { origin: "http://localhost:5173" }],
    ["a client that is not a browser (no Origin)", {}],
    ["a same-origin fetch without Origin", { "sec-fetch-site": "same-origin" }],
  ])("lets a POST from %s reach the route", async (_case, headers) => {
    const response = await signUp(headers);

    expect(response?.statusCode).toBe(400);
    expect(response?.json()).toEqual({ error: "password_too_short" });
  });

  it("blocks a cross-site sign-out without touching the cookie", async () => {
    const response = await app?.inject({
      method: "POST",
      url: "/auth/sign-out",
      headers: { origin: "https://evil.example" },
    });

    expect(response?.statusCode).toBe(403);
    expect(response?.headers["set-cookie"]).toBeUndefined();
  });

  it("does not check safe methods such as GET", async () => {
    const response = await app?.inject({
      method: "GET",
      url: "/health",
      headers: { origin: "https://evil.example" },
    });

    expect(response?.statusCode).toBe(200);
  });
});
