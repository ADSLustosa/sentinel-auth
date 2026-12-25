import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password-hasher.ts";
import { PrismaService } from "../src/database/prisma.service.ts";
import { SessionStore } from "../src/sessions/session-store.ts";
import { startMigratedPostgres } from "./support/postgres.ts";
import { startTestApp } from "./support/test-app.ts";
import { type StartedValkey, startValkey } from "./support/valkey.ts";

const password = "correct horse battery staple 42";

// O Set-Cookie inteiro, atributo por atributo: qualquer mudança quebra o teste.
const sessionSetCookie =
  /^__Host-session=([A-Za-z0-9_-]{43}); Path=\/; Secure; HttpOnly; SameSite=Strict$/;

// Desde a Etapa 8 o login também entrega o cookie de aparelho: o de sessão é
// procurado pelo nome.
const sessionCookieOf = (header: unknown): string =>
  (Array.isArray(header) ? header : [header])
    .map(String)
    .find((cookie) => cookie.startsWith("__Host-session=")) ?? "";

describe("POST /auth/sign-in", () => {
  let container: StartedPostgreSqlContainer | undefined;
  let valkey: StartedValkey | undefined;
  let app: NestFastifyApplication | undefined;
  let prisma: PrismaService;
  let aliceId = "";

  beforeAll(async () => {
    [container, valkey] = await Promise.all([
      startMigratedPostgres(),
      startValkey(),
    ]);
    app = await startTestApp(container.getConnectionUri(), {
      VALKEY_URL: valkey.url,
    });
    prisma = app.get(PrismaService);
    const alice = await prisma.user.create({
      data: {
        email: "alice@example.com",
        passwordCredential: { create: { hash: await hashPassword(password) } },
      },
    });
    aliceId = alice.id;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await Promise.all([container?.stop(), valkey?.container.stop()]);
  });

  // Cada teste usa um User-Agent próprio para achar só os eventos dele.
  const signIn = (payload: object, userAgent: string) =>
    app?.inject({
      method: "POST",
      url: "/auth/sign-in",
      payload,
      headers: { "user-agent": userAgent },
    });

  const eventsFrom = (userAgent: string) =>
    prisma.loginEvent.findMany({
      where: { userAgent },
      select: { userId: true, ipAddress: true, outcome: true },
    });

  it("signs in, sets the session cookie and records the success", async () => {
    const response = await signIn(
      { email: "alice@example.com", password },
      "test/success",
    );

    expect(response?.statusCode).toBe(204);
    expect(response?.body).toBe("");
    const token = sessionSetCookie.exec(
      sessionCookieOf(response?.headers["set-cookie"]),
    )?.[1];
    expect(token).toBeDefined();
    const session = await app?.get(SessionStore).resolve(token ?? "");
    expect(session?.userId).toBe(aliceId);
    expect(await eventsFrom("test/success")).toEqual([
      { userId: aliceId, ipAddress: "127.0.0.1", outcome: "SUCCEEDED" },
    ]);
  });

  it("normalizes the email and the password (NFKC) like the sign-up", async () => {
    // "４２" (largura total) vira "42" na normalização NFKC.
    const response = await signIn(
      {
        email: "  Alice@Example.COM ",
        password: "correct horse battery staple ４２",
      },
      "test/normalized",
    );

    expect(response?.statusCode).toBe(204);
    expect(sessionCookieOf(response?.headers["set-cookie"])).toMatch(
      sessionSetCookie,
    );
  });

  it("rejects a wrong password with 401 and records the failure", async () => {
    const response = await signIn(
      { email: "alice@example.com", password: "wrong horse battery staple 42" },
      "test/wrong-password",
    );

    expect(response?.statusCode).toBe(401);
    expect(response?.json()).toEqual({ error: "invalid_credentials" });
    expect(response?.headers["set-cookie"]).toBeUndefined();
    expect(await eventsFrom("test/wrong-password")).toEqual([
      { userId: aliceId, ipAddress: "127.0.0.1", outcome: "FAILED" },
    ]);
  });

  it("answers an unknown email the same way and records no user", async () => {
    const response = await signIn(
      { email: "nobody@example.com", password },
      "test/unknown-email",
    );

    expect(response?.statusCode).toBe(401);
    expect(response?.json()).toEqual({ error: "invalid_credentials" });
    expect(response?.headers["set-cookie"]).toBeUndefined();
    expect(await eventsFrom("test/unknown-email")).toEqual([
      { userId: null, ipAddress: "127.0.0.1", outcome: "FAILED" },
    ]);
  });

  it("rejects a password longer than the policy allows", async () => {
    const response = await signIn(
      { email: "alice@example.com", password: "x".repeat(129) },
      "test/too-long",
    );

    expect(response?.statusCode).toBe(401);
    expect(response?.json()).toEqual({ error: "invalid_credentials" });
    expect(await eventsFrom("test/too-long")).toEqual([
      { userId: aliceId, ipAddress: "127.0.0.1", outcome: "FAILED" },
    ]);
  });

  it.each([
    ["no fields", {}],
    ["an invalid email", { email: "not-an-email", password }],
    ["no password", { email: "alice@example.com" }],
    ["a non-string password", { email: "alice@example.com", password: 42 }],
  ])("answers 400 to %s", async (_case, payload) => {
    const response = await signIn(payload, "test/invalid");

    expect(response?.statusCode).toBe(400);
    expect(response?.json()).toEqual({ error: "invalid_request" });
  });
});
