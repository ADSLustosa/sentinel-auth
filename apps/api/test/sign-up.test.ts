import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { verifyPassword } from "../src/auth/password-hasher.ts";
import { PrismaService } from "../src/database/prisma.service.ts";
import {
  type FakePwnedPasswords,
  startFakePwnedPasswords,
} from "./support/fake-pwned-passwords.ts";
import { startMigratedPostgres } from "./support/postgres.ts";
import { startTestApp } from "./support/test-app.ts";

const strong = "correct horse battery staple 42";

describe("POST /auth/sign-up", () => {
  let container: StartedPostgreSqlContainer | undefined;
  let app: NestFastifyApplication | undefined;
  let hibp: FakePwnedPasswords | undefined;
  let prisma: PrismaService;

  beforeAll(async () => {
    hibp = await startFakePwnedPasswords();
    container = await startMigratedPostgres();
    app = await startTestApp(container.getConnectionUri(), {
      PWNED_PASSWORDS_URL: hibp.url,
    });
    prisma = app.get(PrismaService);
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await container?.stop();
    await hibp?.close();
  });

  beforeEach(() => {
    if (hibp) {
      hibp.available = true;
      hibp.breached.clear();
    }
  });

  const signUp = (payload: object) =>
    app?.inject({ method: "POST", url: "/auth/sign-up", payload });

  const usersWith = (email: string) => prisma.user.count({ where: { email } });

  it("creates the account with a normalized email and an Argon2id hash", async () => {
    const response = await signUp({
      email: "  Alice@Example.COM ",
      password: strong,
    });

    expect(response?.statusCode).toBe(202);
    expect(response?.json()).toEqual({ status: "accepted" });
    const user = await prisma.user.findUnique({
      where: { email: "alice@example.com" },
      include: { passwordCredential: true },
    });
    const hash = user?.passwordCredential?.hash ?? "";
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    await expect(verifyPassword(strong, hash)).resolves.toBe(true);
  });

  it("answers the same for an existing email and keeps the first password", async () => {
    await signUp({ email: "bob@example.com", password: strong });
    const again = await signUp({
      email: "bob@example.com",
      password: "another long passphrase 7",
    });

    expect(again?.statusCode).toBe(202);
    expect(again?.json()).toEqual({ status: "accepted" });
    expect(await usersWith("bob@example.com")).toBe(1);
    const credential = await prisma.passwordCredential.findFirst({
      where: { user: { email: "bob@example.com" } },
    });
    await expect(verifyPassword(strong, credential?.hash ?? "")).resolves.toBe(
      true,
    );
  });

  it("rejects a breached password without creating the account", async () => {
    hibp?.breached.add(strong);

    const response = await signUp({
      email: "carol@example.com",
      password: strong,
    });

    expect(response?.statusCode).toBe(400);
    expect(response?.json()).toEqual({ error: "password_breached" });
    expect(await usersWith("carol@example.com")).toBe(0);
  });

  it("rejects a short password before asking the breach API", async () => {
    const asked = hibp?.prefixes.length;

    const response = await signUp({
      email: "dan@example.com",
      password: "too short",
    });

    expect(response?.statusCode).toBe(400);
    expect(response?.json()).toEqual({ error: "password_too_short" });
    expect(hibp?.prefixes.length).toBe(asked);
    expect(await usersWith("dan@example.com")).toBe(0);
  });

  it("answers 503 and creates nothing when the breach API is down", async () => {
    if (hibp) {
      hibp.available = false;
    }

    const response = await signUp({
      email: "erin@example.com",
      password: strong,
    });

    expect(response?.statusCode).toBe(503);
    expect(response?.json()).toEqual({ error: "breach_check_unavailable" });
    expect(await usersWith("erin@example.com")).toBe(0);
  });

  it.each([
    ["no fields", {}],
    ["an invalid email", { email: "not-an-email", password: strong }],
    ["no password", { email: "frank@example.com" }],
    ["a non-string password", { email: "frank@example.com", password: 42 }],
  ])("answers 400 to %s", async (_case, payload) => {
    const response = await signUp(payload);

    expect(response?.statusCode).toBe(400);
    expect(response?.json()).toEqual({ error: "invalid_request" });
  });
});
