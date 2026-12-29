import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password-hasher.ts";
import { PrismaService } from "../src/database/prisma.service.ts";
import { startMigratedPostgres } from "./support/postgres.ts";
import { startTestApp } from "./support/test-app.ts";
import { type StartedValkey, startValkey } from "./support/valkey.ts";

const password = "correct horse battery staple 42";
const metricsToken = "fake_metrics_token-".repeat(3);

describe("production hardening", () => {
  let container: StartedPostgreSqlContainer | undefined;
  let valkey: StartedValkey | undefined;
  let proxied: NestFastifyApplication | undefined;
  let direct: NestFastifyApplication | undefined;

  beforeAll(async () => {
    [container, valkey] = await Promise.all([
      startMigratedPostgres(),
      startValkey(),
    ]);
    const base = { VALKEY_URL: valkey.url };
    proxied = await startTestApp(container.getConnectionUri(), {
      ...base,
      TRUST_PROXY: "10.0.0.0/8",
      METRICS_TOKEN: metricsToken,
    });
    direct = await startTestApp(container.getConnectionUri(), base);
    const prisma = proxied.get(PrismaService);
    const hash = await hashPassword(password);
    for (const email of ["proxied@example.com", "direct@example.com"]) {
      await prisma.user.create({
        data: { email, passwordCredential: { create: { hash } } },
      });
    }
  }, 120_000);

  afterAll(async () => {
    await proxied?.close();
    await direct?.close();
    await Promise.all([container?.stop(), valkey?.container.stop()]);
  });

  const lastIp = async (email: string) => {
    const event = await proxied
      ?.get(PrismaService)
      .loginEvent.findFirstOrThrow({
        where: { user: { email } },
        orderBy: { createdAt: "desc" },
      });
    return event?.ipAddress;
  };

  it("takes the client IP from X-Forwarded-For only behind a trusted proxy", async () => {
    await proxied?.inject({
      method: "POST",
      url: "/auth/sign-in",
      remoteAddress: "10.1.2.3",
      headers: { "x-forwarded-for": "198.51.100.200" },
      payload: { email: "proxied@example.com", password },
    });
    expect(await lastIp("proxied@example.com")).toBe("198.51.100.200");

    // De fora da rede confiável, o cabeçalho é ignorado: senão qualquer um
    // escolheria o próprio IP e driblaria o limite por IP.
    await proxied?.inject({
      method: "POST",
      url: "/auth/sign-in",
      remoteAddress: "203.0.113.5",
      headers: { "x-forwarded-for": "198.51.100.201" },
      payload: { email: "proxied@example.com", password },
    });
    expect(await lastIp("proxied@example.com")).toBe("203.0.113.5");
  });

  it("ignores X-Forwarded-For when no proxy is trusted", async () => {
    await direct?.inject({
      method: "POST",
      url: "/auth/sign-in",
      remoteAddress: "10.1.2.3",
      headers: { "x-forwarded-for": "198.51.100.202" },
      payload: { email: "direct@example.com", password },
    });
    expect(await lastIp("direct@example.com")).toBe("10.1.2.3");
  });

  it("tags every response with a request ID, and never trusts one from outside", async () => {
    const response = await direct?.inject({
      method: "GET",
      url: "/health",
      headers: { "x-request-id": "attacker-chosen\r\nset-cookie: x=1" },
    });
    const id = String(response?.headers["x-request-id"]);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(id).not.toContain("attacker");
  });

  it("exposes Prometheus metrics only with the bearer token", async () => {
    expect(
      (await direct?.inject({ method: "GET", url: "/metrics" }))?.statusCode,
    ).toBe(404);
    const anonymous = await proxied?.inject({ method: "GET", url: "/metrics" });
    expect(anonymous?.statusCode).toBe(401);
    const wrong = await proxied?.inject({
      method: "GET",
      url: "/metrics",
      headers: { authorization: "Bearer wrong" },
    });
    expect(wrong?.statusCode).toBe(401);

    const response = await proxied?.inject({
      method: "GET",
      url: "/metrics",
      headers: { authorization: `Bearer ${metricsToken}` },
    });
    expect(response?.statusCode).toBe(200);
    expect(response?.headers["content-type"]).toMatch(
      /^text\/plain; version=0\.0\.4/,
    );
    expect(response?.body).toContain(
      "# TYPE sentinel_sign_in_attempts_total counter",
    );
    expect(response?.body).toMatch(
      /sentinel_sign_in_attempts_total\{outcome="SUCCEEDED"\} [1-9]/,
    );
    expect(response?.body).toContain(
      'sentinel_risk_decisions_total{decision="ALLOW"}',
    );
  });
});
