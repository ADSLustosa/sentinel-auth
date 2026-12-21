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
const cleared =
  "__Host-session=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0";
// Valor obviamente falso e de baixa entropia: não parece segredo para o gitleaks.
const fakeToken = "fake_token-".repeat(4);

describe("GET /auth/session and POST /auth/sign-out", () => {
  let container: StartedPostgreSqlContainer | undefined;
  let valkey: StartedValkey | undefined;
  let app: NestFastifyApplication | undefined;
  let aliceId = "";

  beforeAll(async () => {
    [container, valkey] = await Promise.all([
      startMigratedPostgres(),
      startValkey(),
    ]);
    app = await startTestApp(container.getConnectionUri(), {
      VALKEY_URL: valkey.url,
    });
    const alice = await app.get(PrismaService).user.create({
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

  /** Faz login e devolve só o token, tirado do Set-Cookie. */
  const signIn = async (): Promise<string> => {
    const response = await app?.inject({
      method: "POST",
      url: "/auth/sign-in",
      payload: { email: "alice@example.com", password },
    });
    const token = /^__Host-session=([A-Za-z0-9_-]{43});/.exec(
      String(response?.headers["set-cookie"]),
    )?.[1];
    if (token === undefined) {
      throw new Error(`sign-in failed with ${response?.statusCode}`);
    }
    return token;
  };

  const getSession = (cookie?: string) =>
    app?.inject({
      method: "GET",
      url: "/auth/session",
      headers: cookie === undefined ? {} : { cookie },
    });

  const signOut = (cookie?: string) =>
    app?.inject({
      method: "POST",
      url: "/auth/sign-out",
      headers: cookie === undefined ? {} : { cookie },
    });

  it("answers 401 without a session cookie and sets no cookie", async () => {
    const response = await getSession();

    expect(response?.statusCode).toBe(401);
    expect(response?.json()).toEqual({ error: "unauthenticated" });
    expect(response?.headers["set-cookie"]).toBeUndefined();
  });

  it("returns the user of a valid session", async () => {
    const token = await signIn();

    const response = await getSession(`__Host-session=${token}`);

    expect(response?.statusCode).toBe(200);
    expect(response?.json()).toEqual({ userId: aliceId });
  });

  it("rejects an unknown token and clears the cookie", async () => {
    const response = await getSession(`__Host-session=${fakeToken}`);

    expect(response?.statusCode).toBe(401);
    expect(response?.json()).toEqual({ error: "unauthenticated" });
    expect(response?.headers["set-cookie"]).toBe(cleared);
  });

  it("rejects a session cookie sent twice (cookie tossing)", async () => {
    const token = await signIn();

    const response = await getSession(
      `__Host-session=${fakeToken}; __Host-session=${token}`,
    );

    expect(response?.statusCode).toBe(401);
    expect(response?.headers["set-cookie"]).toBe(cleared);
  });

  it("signs out on the server: the old token stops working", async () => {
    const token = await signIn();

    const response = await signOut(`__Host-session=${token}`);

    expect(response?.statusCode).toBe(204);
    expect(response?.headers["set-cookie"]).toBe(cleared);
    await expect(app?.get(SessionStore).resolve(token)).resolves.toBe(
      undefined,
    );
    expect((await getSession(`__Host-session=${token}`))?.statusCode).toBe(401);
  });

  it("signs out without a session too, clearing the cookie", async () => {
    const response = await signOut();

    expect(response?.statusCode).toBe(204);
    expect(response?.headers["set-cookie"]).toBe(cleared);
  });
});
