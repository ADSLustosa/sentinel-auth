import { Logger } from "@nestjs/common";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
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

  it("records a blocked attempt as RATE_LIMITED, without looking up the account", async () => {
    await failFrom("203.0.113.20", 21);

    const events = await prisma.loginEvent.findMany({
      where: { ipAddress: "203.0.113.20" },
      select: { outcome: true, userId: true },
    });

    expect(events.filter((e) => e.outcome === "FAILED")).toHaveLength(20);
    expect(events.filter((e) => e.outcome === "RATE_LIMITED")).toEqual([
      { outcome: "RATE_LIMITED", userId: null },
    ]);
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

  // Por último: o pico liga o modo de defesa para o resto do arquivo.
  it("switches to a defense mode after a spike of failures and warns once", async () => {
    const warn = vi.spyOn(Logger.prototype, "warn");
    // 110 falhas em poucos segundos, espalhadas por 11 IPs e 110 e-mails:
    // nenhum limite por IP ou por conta dispara antes do global (a folga de 10
    // cobre a virada do minuto no meio do laço).
    for (let ip = 1; ip <= 11; ip++) {
      for (let j = 1; j <= 10; j++) {
        await signInFrom(
          `192.0.2.${ip}`,
          `spike-${ip}-${j}@example.com`,
          tooLong,
        );
      }
    }

    // Um IP novo, com a senha certa: no modo de defesa só cabem 5 por minuto.
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const response = await signInFrom(
        "192.0.2.200",
        "alice@example.com",
        password,
      );
      statuses.push(response?.statusCode ?? 0);
    }

    expect(statuses).toEqual([204, 204, 204, 204, 204, 429]);
    const alerts = warn.mock.calls.filter(([message]) =>
      String(message).includes("defense mode"),
    );
    expect(alerts).toHaveLength(1);
    warn.mockRestore();
    // 116 requisições, cada falha com uma escrita no banco: os 5 s padrão do
    // Vitest não bastam numa máquina lenta ou com a suíte em paralelo.
  }, 30_000);
});
