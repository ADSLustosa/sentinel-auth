import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password-hasher.ts";
import { PrismaService } from "../src/database/prisma.service.ts";
import { decodeBase32 } from "../src/mfa/base32.ts";
import { generateTotp, TOTP_PERIOD_SECONDS } from "../src/mfa/totp.ts";
import { startMigratedPostgres } from "./support/postgres.ts";
import { startTestApp } from "./support/test-app.ts";
import { type StartedValkey, startValkey } from "./support/valkey.ts";

const password = "correct horse battery staple 42";
const challengeCookie =
  /^__Host-mfa=([A-Za-z0-9_-]{43}); Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=300$/;
const clearedChallenge =
  "__Host-mfa=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0";

const codeFor = (secret: string, stepOffset = 0): string =>
  generateTotp(
    decodeBase32(secret),
    Math.floor(Date.now() / 1000 / TOTP_PERIOD_SECONDS) + stepOffset,
  );

const cookiesOf = (header: unknown): string[] =>
  (Array.isArray(header) ? header : [header]).map(String);

describe("sign-in with a second factor", () => {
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

  const signIn = (email: string, attempt = password) =>
    app?.inject({
      method: "POST",
      url: "/auth/sign-in",
      payload: { email, password: attempt },
    });

  const verify = (cookie: string, code: string) =>
    app?.inject({
      method: "POST",
      url: "/auth/mfa/verify",
      headers: { cookie },
      payload: { code },
    });

  /** Usuário com MFA ligado; devolve e-mail, ID, segredo e códigos. */
  const enrolledUser = async () => {
    users += 1;
    const email = `mfa-sign-in-${users}@example.com`;
    const user = await prisma.user.create({
      data: { email, passwordCredential: { create: { hash } } },
    });
    const first = await signIn(email);
    const cookie = String(first?.headers["set-cookie"]).split(";")[0] ?? "";
    const setup = await app?.inject({
      method: "POST",
      url: "/auth/mfa/totp/setup",
      headers: { cookie },
      payload: { password },
    });
    const { secret } = (setup?.json() ?? {}) as { secret: string };
    const confirm = await app?.inject({
      method: "POST",
      url: "/auth/mfa/totp/confirm",
      headers: { cookie },
      payload: { code: codeFor(secret) },
    });
    const { recoveryCodes } = (confirm?.json() ?? {}) as {
      recoveryCodes: string[];
    };
    return { email, id: user.id, secret, recoveryCodes };
  };

  /** Primeira etapa do login: devolve o cookie do desafio. */
  const challengeFor = async (email: string): Promise<string> => {
    const response = await signIn(email);
    const header = cookiesOf(response?.headers["set-cookie"])[0] ?? "";
    return header.split(";")[0] ?? "";
  };

  it("asks for the second factor instead of opening a session", async () => {
    const { email, id } = await enrolledUser();
    const response = await signIn(email);

    expect(response?.statusCode).toBe(202);
    expect(response?.json()).toEqual({ status: "mfa_required" });
    const cookies = cookiesOf(response?.headers["set-cookie"]);
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatch(challengeCookie);
    const last = await prisma.loginEvent.findFirst({
      where: { userId: id },
      orderBy: { createdAt: "desc" },
    });
    expect(last?.outcome).toBe("MFA_PENDING");
  });

  it("answers a wrong password for an MFA user exactly like for anyone", async () => {
    const { email } = await enrolledUser();
    const response = await signIn(email, "wrong password, long enough");

    expect(response?.statusCode).toBe(401);
    expect(response?.json()).toEqual({ error: "invalid_credentials" });
    expect(response?.headers["set-cookie"]).toBeUndefined();
  });

  it("opens the session after a valid code and clears the challenge", async () => {
    const { email, id, secret } = await enrolledUser();
    const challenge = await challengeFor(email);
    const response = await verify(challenge, codeFor(secret, 1));

    expect(response?.statusCode).toBe(204);
    const cookies = cookiesOf(response?.headers["set-cookie"]);
    expect(cookies).toContain(clearedChallenge);
    const session = cookies.find((c) => c.startsWith("__Host-session="));
    expect(session).toMatch(/^__Host-session=[A-Za-z0-9_-]{43};/);
    const check = await app?.inject({
      method: "GET",
      url: "/auth/session",
      headers: { cookie: String(session).split(";")[0] },
    });
    expect(check?.json()).toEqual({ userId: id });
    const last = await prisma.loginEvent.findFirst({
      where: { userId: id },
      orderBy: { createdAt: "desc" },
    });
    expect(last?.outcome).toBe("SUCCEEDED");
  });

  it("uses a challenge once", async () => {
    const { email, recoveryCodes } = await enrolledUser();
    const challenge = await challengeFor(email);
    await verify(challenge, recoveryCodes[0] ?? "");
    const again = await verify(challenge, recoveryCodes[1] ?? "");

    expect(again?.statusCode).toBe(401);
    expect(again?.json()).toEqual({ error: "mfa_challenge_expired" });
  });

  it("accepts each recovery code once", async () => {
    const { email, recoveryCodes } = await enrolledUser();
    const code = (recoveryCodes[2] ?? "").toUpperCase();
    expect((await verify(await challengeFor(email), code))?.statusCode).toBe(
      204,
    );
    const reuse = await verify(await challengeFor(email), code);
    expect(reuse?.statusCode).toBe(401);
    expect(reuse?.json()).toEqual({ error: "invalid_mfa_code" });
  });

  it("records a wrong code and kills the challenge after 5 attempts", async () => {
    const { email, id, secret } = await enrolledUser();
    const challenge = await challengeFor(email);
    for (let i = 0; i < 4; i++) {
      const wrong = await verify(challenge, codeFor(secret, 10 + i));
      expect(wrong?.statusCode).toBe(401);
      expect(wrong?.json()).toEqual({ error: "invalid_mfa_code" });
    }
    expect(
      await prisma.loginEvent.count({
        where: { userId: id, outcome: "MFA_FAILED" },
      }),
    ).toBe(4);

    await verify(challenge, codeFor(secret, 20));
    const late = await verify(challenge, codeFor(secret));
    expect(late?.statusCode).toBe(401);
    expect(late?.json()).toEqual({ error: "mfa_challenge_expired" });
  });

  it("limits wrong codes per account across challenges", async () => {
    const { email, secret } = await enrolledUser();
    for (let i = 0; i < 5; i++) {
      await verify(await challengeFor(email), codeFor(secret, 30 + i));
    }
    const response = await verify(await challengeFor(email), codeFor(secret));

    expect(response?.statusCode).toBe(429);
    expect(response?.json()).toEqual({ error: "too_many_attempts" });
    expect(Number(response?.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("refuses a missing, forged or doubled challenge cookie", async () => {
    for (const cookie of [
      "",
      `__Host-mfa=${"fake_token-".repeat(4)}`,
      "__Host-mfa=a; __Host-mfa=b",
    ]) {
      const response = await verify(cookie, "123456");
      expect(response?.statusCode).toBe(401);
      expect(response?.json()).toEqual({ error: "mfa_challenge_expired" });
    }
  });
});
