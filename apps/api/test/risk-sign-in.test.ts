import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password-hasher.ts";
import { PrismaService } from "../src/database/prisma.service.ts";
import { startMigratedPostgres } from "./support/postgres.ts";
import { startTestApp } from "./support/test-app.ts";
import { type StartedValkey, startValkey } from "./support/valkey.ts";

const password = "correct horse battery staple 42";
const deviceCookie =
  /^__Host-device=([A-Za-z0-9_-]{43}); Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=31536000$/;

const cookieNamed = (header: unknown, name: string): string | undefined =>
  (Array.isArray(header) ? header : [header])
    .map(String)
    .find((c) => c.startsWith(`${name}=`));

describe("risk-based sign-in", () => {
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
    });
    prisma = app.get(PrismaService);
    hash = await hashPassword(password);
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await Promise.all([container?.stop(), valkey?.container.stop()]);
  });

  const newUser = async () => {
    users += 1;
    const email = `risk-${users}@example.com`;
    const user = await prisma.user.create({
      data: { email, passwordCredential: { create: { hash } } },
    });
    return { email, id: user.id };
  };

  const signIn = (
    email: string,
    ip: string,
    device?: string,
    attempt = password,
  ) =>
    app?.inject({
      method: "POST",
      url: "/auth/sign-in",
      remoteAddress: ip,
      headers: device === undefined ? {} : { cookie: device },
      payload: { email, password: attempt },
    });

  const lastEvent = (userId: string) =>
    prisma.loginEvent.findFirstOrThrow({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: {
        outcome: true,
        riskScore: true,
        riskReasons: true,
        riskDecision: true,
      },
    });

  /** O cookie de aparelho da resposta, pronto para mandar de volta. */
  const deviceFrom = (response: Awaited<ReturnType<typeof signIn>>): string =>
    cookieNamed(response?.headers["set-cookie"], "__Host-device")?.split(
      ";",
    )[0] ?? "";

  it("allows the first sign-in and remembers the device for a year", async () => {
    const { email, id } = await newUser();
    const response = await signIn(email, "198.51.100.7");

    expect(response?.statusCode).toBe(204);
    expect(
      cookieNamed(response?.headers["set-cookie"], "__Host-device"),
    ).toMatch(deviceCookie);
    expect(await lastEvent(id)).toEqual({
      outcome: "SUCCEEDED",
      riskScore: 10,
      riskReasons: ["first_sign_in"],
      riskDecision: "ALLOW",
    });
  });

  it("scores zero on a known device in a known network", async () => {
    const { email, id } = await newUser();
    const device = deviceFrom(await signIn(email, "198.51.100.7"));
    const response = await signIn(email, "198.51.100.8", device);

    expect(response?.statusCode).toBe(204);
    expect(await lastEvent(id)).toMatchObject({
      riskScore: 0,
      riskReasons: [],
      riskDecision: "ALLOW",
    });
  });

  it("lets a step-up through for an account without a second factor, and says so", async () => {
    const { email, id } = await newUser();
    await signIn(email, "198.51.100.7");
    const response = await signIn(email, "203.0.113.9");

    expect(response?.statusCode).toBe(204);
    expect(await lastEvent(id)).toEqual({
      outcome: "SUCCEEDED",
      riskScore: 45,
      riskReasons: ["new_device", "new_network", "no_second_factor"],
      riskDecision: "STEP_UP",
    });
  });

  it("blocks a risky sign-in with the right password, answering like a wrong one", async () => {
    const { email, id } = await newUser();
    await signIn(email, "198.51.100.7");
    for (const ip of ["192.0.2.31", "192.0.2.32", "192.0.2.33"]) {
      await signIn(email, ip, undefined, "wrong password, long enough");
    }
    const response = await signIn(email, "203.0.113.40");

    expect(response?.statusCode).toBe(401);
    expect(response?.json()).toEqual({ error: "invalid_credentials" });
    expect(response?.headers["set-cookie"]).toBeUndefined();
    expect(await lastEvent(id)).toEqual({
      outcome: "BLOCKED",
      riskScore: 70,
      riskReasons: ["new_device", "new_network", "recent_failures"],
      riskDecision: "BLOCK",
    });
  });

  it("does not treat another user's device as known", async () => {
    const first = await newUser();
    const device = deviceFrom(await signIn(first.email, "198.51.100.7"));
    const second = await newUser();
    await signIn(second.email, "198.51.100.9");
    await signIn(second.email, "198.51.100.10", device);

    expect((await lastEvent(second.id)).riskReasons).toContain("new_device");
  });

  it("shows the signed-in user their own recent activity only", async () => {
    const { email } = await newUser();
    const other = await newUser();
    await signIn(other.email, "198.51.100.50");
    const first = await signIn(email, "198.51.100.51");
    const device = deviceFrom(first);
    const session =
      cookieNamed(first?.headers["set-cookie"], "__Host-session")?.split(
        ";",
      )[0] ?? "";

    const response = await app?.inject({
      method: "GET",
      url: "/auth/activity",
      headers: { cookie: `${session}; ${device}` },
    });
    expect(response?.statusCode).toBe(200);
    const { events } = (response?.json() ?? {}) as {
      events: Array<Record<string, unknown>>;
    };
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      ipAddress: "198.51.100.51",
      userAgent: "lightMyRequest",
      outcome: "SUCCEEDED",
      riskScore: 10,
      riskDecision: "ALLOW",
      riskReasons: ["first_sign_in"],
    });

    const anonymous = await app?.inject({
      method: "GET",
      url: "/auth/activity",
    });
    expect(anonymous?.statusCode).toBe(401);
  });
});
