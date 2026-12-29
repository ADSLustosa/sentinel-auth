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

/** O código que o app autenticador mostraria agora, deslocado em passos. */
const codeFor = (secret: string, stepOffset = 0): string =>
  generateTotp(
    decodeBase32(secret),
    Math.floor(Date.now() / 1000 / TOTP_PERIOD_SECONDS) + stepOffset,
  );

describe("TOTP enrollment", () => {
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

  /** Usuário novo com uma sessão aberta; devolve o e-mail, o ID e o cookie. */
  const signedInUser = async () => {
    users += 1;
    const email = `mfa-${users}@example.com`;
    const user = await prisma.user.create({
      data: { email, passwordCredential: { create: { hash } } },
    });
    const response = await app?.inject({
      method: "POST",
      url: "/auth/sign-in",
      payload: { email, password },
    });
    const cookie = String(response?.headers["set-cookie"]).split(";")[0] ?? "";
    return { email, id: user.id, cookie };
  };

  const call = (
    method: "GET" | "POST",
    url: string,
    cookie: string,
    payload?: object,
  ) =>
    app?.inject({
      method,
      url,
      headers: { cookie },
      ...(payload === undefined ? {} : { payload }),
    });

  /** Cadastro completo: setup com a senha e confirmação com um código. */
  const enroll = async (cookie: string) => {
    const setup = await call("POST", "/auth/mfa/totp/setup", cookie, {
      password,
    });
    const { secret } = (setup?.json() ?? {}) as { secret: string };
    const confirm = await call("POST", "/auth/mfa/totp/confirm", cookie, {
      code: codeFor(secret),
    });
    const { recoveryCodes } = (confirm?.json() ?? {}) as {
      recoveryCodes: string[];
    };
    return { secret, recoveryCodes };
  };

  it("requires a session for every MFA route", async () => {
    for (const [method, url] of [
      ["GET", "/auth/mfa"],
      ["POST", "/auth/mfa/totp/setup"],
      ["POST", "/auth/mfa/totp/confirm"],
      ["POST", "/auth/mfa/recovery-codes"],
      ["POST", "/auth/mfa/totp/disable"],
    ] as const) {
      const response = await call(method, url, "", {});
      expect(response?.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it("starts with MFA off", async () => {
    const { cookie } = await signedInUser();
    const response = await call("GET", "/auth/mfa", cookie);

    expect(response?.statusCode).toBe(200);
    expect(response?.json()).toEqual({
      totp: false,
      recoveryCodesRemaining: 0,
    });
  });

  it("asks for the password again before showing a secret", async () => {
    const { cookie } = await signedInUser();
    const response = await call("POST", "/auth/mfa/totp/setup", cookie, {
      password: "wrong password, long enough",
    });

    expect(response?.statusCode).toBe(401);
    expect(response?.json()).toEqual({ error: "invalid_credentials" });
  });

  it("returns a secret and an otpauth URI, and stores the secret encrypted", async () => {
    const { cookie, email, id } = await signedInUser();
    const response = await call("POST", "/auth/mfa/totp/setup", cookie, {
      password,
    });

    expect(response?.statusCode).toBe(200);
    const body = (response?.json() ?? {}) as {
      secret: string;
      otpauthUri: string;
    };
    expect(body.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(body.otpauthUri).toBe(
      `otpauth://totp/sentinel-auth:${encodeURIComponent(email)}?secret=${body.secret}&issuer=sentinel-auth&algorithm=SHA1&digits=6&period=30`,
    );
    const row = await prisma.totpCredential.findUniqueOrThrow({
      where: { userId: id },
    });
    expect(row.confirmedAt).toBeNull();
    expect(row.secret).toMatch(/^v1\./);
    expect(row.secret).not.toContain(body.secret);
    expect(response?.headers["cache-control"]).toBe("no-store");
  });

  it("keeps MFA off until a code confirms the setup", async () => {
    const { cookie } = await signedInUser();
    const setup = await call("POST", "/auth/mfa/totp/setup", cookie, {
      password,
    });
    const { secret } = (setup?.json() ?? {}) as { secret: string };

    const wrong = await call("POST", "/auth/mfa/totp/confirm", cookie, {
      code: codeFor(secret, 5),
    });
    expect(wrong?.statusCode).toBe(400);
    expect(wrong?.json()).toEqual({ error: "invalid_mfa_code" });
    expect((await call("GET", "/auth/mfa", cookie))?.json()).toEqual({
      totp: false,
      recoveryCodesRemaining: 0,
    });
  });

  it("refuses a confirmation without a pending setup", async () => {
    const { cookie } = await signedInUser();
    const response = await call("POST", "/auth/mfa/totp/confirm", cookie, {
      code: "123456",
    });

    expect(response?.statusCode).toBe(400);
    expect(response?.json()).toEqual({ error: "mfa_setup_required" });
  });

  it("turns MFA on, returns 10 recovery codes once and stores only digests", async () => {
    const { cookie, id } = await signedInUser();
    const { recoveryCodes } = await enroll(cookie);

    expect(recoveryCodes).toHaveLength(10);
    expect((await call("GET", "/auth/mfa", cookie))?.json()).toEqual({
      totp: true,
      recoveryCodesRemaining: 10,
    });
    const stored = await prisma.recoveryCode.findMany({
      where: { userId: id },
    });
    expect(stored).toHaveLength(10);
    for (const row of stored) {
      expect(recoveryCodes.join(" ")).not.toContain(row.codeHash);
      expect(row.codeHash).toMatch(/^[A-Za-z0-9_-]{43}$/);
    }
  });

  it("refuses a second setup while MFA is on", async () => {
    const { cookie } = await signedInUser();
    await enroll(cookie);
    const response = await call("POST", "/auth/mfa/totp/setup", cookie, {
      password,
    });

    expect(response?.statusCode).toBe(409);
    expect(response?.json()).toEqual({ error: "mfa_already_enabled" });
  });

  it("ends the user's other sessions when MFA is turned on", async () => {
    const { cookie, email } = await signedInUser();
    const other = await app?.inject({
      method: "POST",
      url: "/auth/sign-in",
      payload: { email, password },
    });
    const otherCookie =
      String(other?.headers["set-cookie"]).split(";")[0] ?? "";
    await enroll(cookie);

    expect((await call("GET", "/auth/session", otherCookie))?.statusCode).toBe(
      401,
    );
    expect((await call("GET", "/auth/session", cookie))?.statusCode).toBe(200);
  });

  it("replaces all recovery codes with the password and a current code", async () => {
    const { cookie } = await signedInUser();
    const { secret, recoveryCodes } = await enroll(cookie);
    const response = await call("POST", "/auth/mfa/recovery-codes", cookie, {
      password,
      code: codeFor(secret, 1),
    });

    expect(response?.statusCode).toBe(200);
    const { recoveryCodes: fresh } = (response?.json() ?? {}) as {
      recoveryCodes: string[];
    };
    expect(fresh).toHaveLength(10);
    expect(fresh.some((code) => recoveryCodes.includes(code))).toBe(false);
  });

  it("does not accept the same TOTP code twice", async () => {
    const { cookie } = await signedInUser();
    const setup = await call("POST", "/auth/mfa/totp/setup", cookie, {
      password,
    });
    const { secret } = (setup?.json() ?? {}) as { secret: string };
    const code = codeFor(secret);
    await call("POST", "/auth/mfa/totp/confirm", cookie, { code });

    const replay = await call("POST", "/auth/mfa/recovery-codes", cookie, {
      password,
      code,
    });
    expect(replay?.statusCode).toBe(400);
    expect(replay?.json()).toEqual({ error: "invalid_mfa_code" });
  });

  it("turns MFA off only with the password and a second factor", async () => {
    const { cookie, id } = await signedInUser();
    const { recoveryCodes } = await enroll(cookie);

    const withoutFactor = await call("POST", "/auth/mfa/totp/disable", cookie, {
      password,
      code: "000000",
    });
    expect(withoutFactor?.statusCode).toBe(400);

    const response = await call("POST", "/auth/mfa/totp/disable", cookie, {
      password,
      code: recoveryCodes[0],
    });
    expect(response?.statusCode).toBe(204);
    expect((await call("GET", "/auth/mfa", cookie))?.json()).toEqual({
      totp: false,
      recoveryCodesRemaining: 0,
    });
    expect(await prisma.recoveryCode.count({ where: { userId: id } })).toBe(0);
  });
});
