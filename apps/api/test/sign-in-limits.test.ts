import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password-hasher.ts";
import { PrismaService } from "../src/database/prisma.service.ts";
import { startMigratedPostgres } from "./support/postgres.ts";
import { startTestApp } from "./support/test-app.ts";
import { type StartedValkey, startValkey } from "./support/valkey.ts";

const password = "correct horse battery staple 42";

describe("sign-in limits", () => {
  let container: StartedPostgreSqlContainer | undefined;
  let valkey: StartedValkey | undefined;
  let app: NestFastifyApplication | undefined;
  let prisma: PrismaService;

  beforeAll(async () => {
    [container, valkey] = await Promise.all([
      startMigratedPostgres(),
      startValkey(),
    ]);
    app = await startTestApp(container.getConnectionUri(), {
      VALKEY_URL: valkey.url,
    });
    prisma = app.get(PrismaService);
    const hash = await hashPassword(password);
    for (const email of ["alice@example.com", "bob@example.com"]) {
      await prisma.user.create({
        data: { email, passwordCredential: { create: { hash } } },
      });
    }
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await Promise.all([container?.stop(), valkey?.container.stop()]);
  });

  // Cada teste usa um IP próprio (faixa de documentação, RFC 5737).
  const signInFrom = (ip: string, email: string, attempt: string) =>
    app?.inject({
      method: "POST",
      url: "/auth/sign-in",
      payload: { email, password: attempt },
      remoteAddress: ip,
    });

  // Um e-mail diferente a cada tentativa: só o limite por IP entra em jogo.
  // A senha passa do teto de 128 caracteres, então o login recusa sem rodar o
  // Argon2id: as tentativas cabem com folga num minuto mesmo numa máquina
  // ocupada (a janela é deslizante; tentativas lentas demais já "saem" dela).
  const tooLong = "x".repeat(129);
  const failFrom = async (ip: string, times: number) => {
    const statuses: number[] = [];
    for (let i = 0; i < times; i++) {
      const response = await signInFrom(ip, `nobody-${i}@example.com`, tooLong);
      statuses.push(response?.statusCode ?? 0);
    }
    return statuses;
  };

  it("answers 429 after 20 attempts from one IP, even with the right password", async () => {
    expect(await failFrom("203.0.113.10", 20)).toEqual(Array(20).fill(401));

    const response = await signInFrom(
      "203.0.113.10",
      "alice@example.com",
      password,
    );

    expect(response?.statusCode).toBe(429);
    expect(response?.json()).toEqual({ error: "too_many_attempts" });
    const retryAfter = Number(response?.headers["retry-after"]);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(response?.headers["set-cookie"]).toBeUndefined();
  });

  it("blocks before looking at the password or writing to the database", async () => {
    await failFrom("203.0.113.20", 21);

    const recorded = await prisma.loginEvent.count({
      where: { ipAddress: "203.0.113.20" },
    });

    expect(recorded).toBe(20);
  });

  it("counts each IP apart", async () => {
    await failFrom("203.0.113.30", 21);

    const response = await signInFrom(
      "203.0.113.31",
      "alice@example.com",
      password,
    );

    expect(response?.statusCode).toBe(204);
  });

  it("answers 429 after 5 wrong passwords for one account, from any IP", async () => {
    // Cada falha vem de um IP diferente: só o limite por conta pode barrar.
    for (let i = 0; i < 5; i++) {
      const response = await signInFrom(
        `198.51.100.${i + 1}`,
        "bob@example.com",
        "wrong horse battery staple 42",
      );
      expect(response?.statusCode).toBe(401);
    }

    const response = await signInFrom(
      "198.51.100.9",
      "bob@example.com",
      password,
    );

    expect(response?.statusCode).toBe(429);
    expect(response?.json()).toEqual({ error: "too_many_attempts" });
    const retryAfter = Number(response?.headers["retry-after"]);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(15 * 60);
  });

  it("answers an unknown email the same way, so the limit reveals nothing", async () => {
    for (let i = 0; i < 5; i++) {
      await signInFrom(
        `198.51.100.${i + 11}`,
        "ghost@example.com",
        "wrong horse battery staple 42",
      );
    }

    const response = await signInFrom(
      "198.51.100.19",
      "ghost@example.com",
      password,
    );

    expect(response?.statusCode).toBe(429);
    expect(response?.json()).toEqual({ error: "too_many_attempts" });
  });
});
