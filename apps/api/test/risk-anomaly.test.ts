import { createHash } from "node:crypto";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password-hasher.ts";
import { PrismaService } from "../src/database/prisma.service.ts";
import { startMigratedPostgres } from "./support/postgres.ts";
import { startTestApp } from "./support/test-app.ts";
import { type StartedValkey, startValkey } from "./support/valkey.ts";

const password = "correct horse battery staple 42";
const device = "fake_device-".repeat(4).slice(0, 43);
const HOUR = 3_600_000;

describe("risk engine with the anomaly model on", () => {
  let container: StartedPostgreSqlContainer | undefined;
  let valkey: StartedValkey | undefined;
  let app: NestFastifyApplication | undefined;
  let prisma: PrismaService;
  let hash = "";
  let users = 0;

  beforeAll(async () => {
    [container, valkey] = await Promise.all([
      startMigratedPostgres(),
      startValkey(),
    ]);
    app = await startTestApp(container.getConnectionUri(), {
      VALKEY_URL: valkey.url,
      ANOMALY_MODEL: "on",
    });
    prisma = app.get(PrismaService);
    hash = await hashPassword(password);
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await Promise.all([container?.stop(), valkey?.container.stop()]);
  });

  /**
   * Usuário com 10 logins bem-sucedidos, um por dia, sempre na mesma hora
   * (deslocada de `shiftHours` em relação a agora), na rede 198.51.100.0/24 e
   * com o aparelho de teste já conhecido. O último foi há `idleDays` dias.
   */
  const userWithHabit = async (shiftHours: number, idleDays = 1) => {
    users += 1;
    const email = `habit-${users}@example.com`;
    const user = await prisma.user.create({
      data: { email, passwordCredential: { create: { hash } } },
    });
    const now = Date.now();
    await prisma.loginEvent.createMany({
      data: Array.from({ length: 10 }, (_, day) => ({
        userId: user.id,
        ipAddress: "198.51.100.20",
        outcome: "SUCCEEDED" as const,
        createdAt: new Date(
          now - (day + idleDays) * 24 * HOUR + shiftHours * HOUR,
        ),
      })),
    });
    await prisma.knownDevice.create({
      data: {
        userId: user.id,
        deviceHash: createHash("sha256").update(device).digest("base64url"),
      },
    });
    return { email, id: user.id };
  };

  const lastEvent = (userId: string) =>
    prisma.loginEvent.findFirstOrThrow({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: { riskScore: true, riskReasons: true, riskDecision: true },
    });

  it("keeps a habitual sign-in low", async () => {
    const { email, id } = await userWithHabit(0);
    const response = await app?.inject({
      method: "POST",
      url: "/auth/sign-in",
      remoteAddress: "198.51.100.21",
      headers: { cookie: `__Host-device=${device}` },
      payload: { email, password },
    });

    expect(response?.statusCode).toBe(204);
    const event = await lastEvent(id);
    expect(event.riskDecision).toBe("ALLOW");
    expect(event.riskReasons).not.toContain("anomalous_pattern");
    expect(event.riskScore).toBeLessThan(10);
  });

  it("raises a takeover-like sign-in above what the rules alone give", async () => {
    const { email, id } = await userWithHabit(12, 5);
    const response = await app?.inject({
      method: "POST",
      url: "/auth/sign-in",
      remoteAddress: "203.0.113.77",
      payload: { email, password },
    });

    // Regras: aparelho novo (25) + rede nova (20) = 45. O modelo vê também a
    // hora fora do hábito depois de dias parado e soma o próprio motivo.
    expect(response?.statusCode).toBe(204);
    const event = await lastEvent(id);
    expect(event.riskReasons).toEqual([
      "new_device",
      "new_network",
      "anomalous_pattern",
      "no_second_factor",
    ]);
    expect(event.riskScore).toBeGreaterThan(55);
    expect(event.riskDecision).toBe("STEP_UP");
  });
});
