import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password-hasher.ts";
import { PrismaService } from "../src/database/prisma.service.ts";
import { startMigratedPostgres } from "./support/postgres.ts";
import { startTestApp } from "./support/test-app.ts";
import { type StartedValkey, startValkey } from "./support/valkey.ts";

const password = "correct horse battery staple 42";

describe("GET /auth/me", () => {
  let container: StartedPostgreSqlContainer | undefined;
  let valkey: StartedValkey | undefined;
  let app: NestFastifyApplication | undefined;

  beforeAll(async () => {
    [container, valkey] = await Promise.all([
      startMigratedPostgres(),
      startValkey(),
    ]);
    app = await startTestApp(container.getConnectionUri(), {
      VALKEY_URL: valkey.url,
    });
    await app.get(PrismaService).user.create({
      data: {
        email: "me@example.com",
        passwordCredential: { create: { hash: await hashPassword(password) } },
      },
    });
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await Promise.all([container?.stop(), valkey?.container.stop()]);
  });

  it("returns who is signed in, with the role and the second factors", async () => {
    const signIn = await app?.inject({
      method: "POST",
      url: "/auth/sign-in",
      payload: { email: "me@example.com", password },
    });
    const cookie = String(signIn?.headers["set-cookie"]).split(";")[0] ?? "";
    const response = await app?.inject({
      method: "GET",
      url: "/auth/me",
      headers: { cookie },
    });

    expect(response?.statusCode).toBe(200);
    expect(response?.json()).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      email: "me@example.com",
      role: "USER",
      totp: false,
      passkeys: 0,
    });
  });

  it("answers 401 without a session", async () => {
    const response = await app?.inject({ method: "GET", url: "/auth/me" });
    expect(response?.statusCode).toBe(401);
  });
});
