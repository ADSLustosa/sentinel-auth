import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password-hasher.ts";
import { PrismaService } from "../src/database/prisma.service.ts";
import { startMigratedPostgres } from "./support/postgres.ts";
import { startTestApp } from "./support/test-app.ts";
import { type StartedValkey, startValkey } from "./support/valkey.ts";
import {
  type CreationOptions,
  type RequestOptions,
  VirtualAuthenticator,
} from "./support/virtual-authenticator.ts";

const password = "correct horse battery staple 42";
// O startTestApp usa esta origem; o RP ID padrão é o host dela.
const origin = "http://localhost:5173";
const rpId = "localhost";

const firstCookie = (header: unknown, name: string): string => {
  const all = (Array.isArray(header) ? header : [header]).map(String);
  return all.find((c) => c.startsWith(`${name}=`))?.split(";")[0] ?? "";
};

describe("passkeys (WebAuthn)", () => {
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

  const post = (url: string, payload: object, cookie = "") =>
    app?.inject({ method: "POST", url, headers: { cookie }, payload });

  const signedInUser = async () => {
    users += 1;
    const email = `passkey-${users}@example.com`;
    const user = await prisma.user.create({
      data: { email, passwordCredential: { create: { hash } } },
    });
    const response = await post("/auth/sign-in", { email, password });
    return {
      email,
      id: user.id,
      cookie: firstCookie(response?.headers["set-cookie"], "__Host-session"),
    };
  };

  /** Cadastra uma passkey para a sessão e devolve o autenticador. */
  const registerPasskey = async (cookie: string, name = "Laptop") => {
    const authenticator = new VirtualAuthenticator(origin, rpId);
    const options = await post(
      "/auth/passkeys/registration/options",
      { password },
      cookie,
    );
    const response = await post(
      "/auth/passkeys/registration/verify",
      {
        name,
        response: authenticator.register(options?.json() as CreationOptions),
      },
      cookie,
    );
    return { authenticator, response };
  };

  /** Login sem senha: opções, cookie do desafio e verificação. */
  const passkeySignIn = async (
    authenticator: VirtualAuthenticator,
    overrides: { origin?: string } = {},
  ) => {
    const options = await post("/auth/passkeys/sign-in/options", {});
    const challenge = firstCookie(
      options?.headers["set-cookie"],
      "__Host-webauthn",
    );
    return post(
      "/auth/passkeys/sign-in/verify",
      {
        response: authenticator.authenticate(
          options?.json() as RequestOptions,
          overrides,
        ),
      },
      challenge,
    );
  };

  it("asks for the password before creating registration options", async () => {
    const { cookie } = await signedInUser();
    const wrong = await post(
      "/auth/passkeys/registration/options",
      { password: "wrong password, long enough" },
      cookie,
    );
    expect(wrong?.statusCode).toBe(401);

    const anonymous = await post("/auth/passkeys/registration/options", {
      password,
    });
    expect(anonymous?.statusCode).toBe(401);
  });

  it("creates options that require a discoverable, user-verified passkey", async () => {
    const { cookie } = await signedInUser();
    const response = await post(
      "/auth/passkeys/registration/options",
      { password },
      cookie,
    );

    expect(response?.statusCode).toBe(200);
    expect(response?.headers["cache-control"]).toBe("no-store");
    const options = response?.json() as {
      challenge: string;
      rp: { id: string; name: string };
      attestation: string;
      authenticatorSelection: { residentKey: string; userVerification: string };
    };
    expect(options.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(options.rp).toEqual({ id: rpId, name: "sentinel-auth" });
    expect(options.attestation).toBe("none");
    expect(options.authenticatorSelection).toMatchObject({
      residentKey: "required",
      userVerification: "required",
    });
  });

  it("registers a passkey and lists it without key material", async () => {
    const { cookie, id } = await signedInUser();
    const { authenticator, response } = await registerPasskey(cookie, "Phone");

    expect(response?.statusCode).toBe(201);
    const list = await app?.inject({
      method: "GET",
      url: "/auth/passkeys",
      headers: { cookie },
    });
    const { passkeys } = (list?.json() ?? {}) as {
      passkeys: Array<Record<string, unknown>>;
    };
    expect(passkeys).toHaveLength(1);
    expect(Object.keys(passkeys[0] ?? {}).sort()).toEqual([
      "createdAt",
      "id",
      "lastUsedAt",
      "name",
    ]);
    expect(passkeys[0]?.name).toBe("Phone");
    const stored = await prisma.webauthnCredential.findFirstOrThrow({
      where: { userId: id },
    });
    expect(stored.id).toBe(authenticator.id);
  });

  it("uses a registration challenge once", async () => {
    const { cookie } = await signedInUser();
    const authenticator = new VirtualAuthenticator(origin, rpId);
    const options = await post(
      "/auth/passkeys/registration/options",
      { password },
      cookie,
    );
    const body = {
      name: "Laptop",
      response: authenticator.register(options?.json() as CreationOptions),
    };
    expect(
      (await post("/auth/passkeys/registration/verify", body, cookie))
        ?.statusCode,
    ).toBe(201);
    const replay = await post(
      "/auth/passkeys/registration/verify",
      body,
      cookie,
    );
    expect(replay?.statusCode).toBe(400);
    expect(replay?.json()).toEqual({ error: "passkey_verification_failed" });
  });

  it("rejects a registration from another origin", async () => {
    const { cookie } = await signedInUser();
    const authenticator = new VirtualAuthenticator(origin, rpId);
    const options = await post(
      "/auth/passkeys/registration/options",
      { password },
      cookie,
    );
    const response = await post(
      "/auth/passkeys/registration/verify",
      {
        name: "Evil",
        response: authenticator.register(options?.json() as CreationOptions, {
          origin: "https://evil.example",
        }),
      },
      cookie,
    );

    expect(response?.statusCode).toBe(400);
    expect(response?.json()).toEqual({ error: "passkey_verification_failed" });
  });

  it("rejects an authenticator that did not verify the user", async () => {
    const { cookie } = await signedInUser();
    const authenticator = new VirtualAuthenticator(origin, rpId, false);
    const options = await post(
      "/auth/passkeys/registration/options",
      { password },
      cookie,
    );
    const response = await post(
      "/auth/passkeys/registration/verify",
      {
        name: "No PIN",
        response: authenticator.register(options?.json() as CreationOptions),
      },
      cookie,
    );

    expect(response?.statusCode).toBe(400);
  });

  it("signs in with a passkey alone and records the success", async () => {
    const { cookie, id } = await signedInUser();
    const { authenticator } = await registerPasskey(cookie);
    const response = await passkeySignIn(authenticator);

    expect(response?.statusCode).toBe(204);
    const session = firstCookie(
      response?.headers["set-cookie"],
      "__Host-session",
    );
    const check = await app?.inject({
      method: "GET",
      url: "/auth/session",
      headers: { cookie: session },
    });
    expect(check?.json()).toEqual({ userId: id });
    const stored = await prisma.webauthnCredential.findFirstOrThrow({
      where: { userId: id },
    });
    expect(stored.lastUsedAt).not.toBeNull();
    expect(stored.counter).toBe(1n);
  });

  it("refuses a passkey sign-in from another origin or without a challenge", async () => {
    const { cookie } = await signedInUser();
    const { authenticator } = await registerPasskey(cookie);

    const evil = await passkeySignIn(authenticator, {
      origin: "https://evil.example",
    });
    expect(evil?.statusCode).toBe(401);
    expect(evil?.json()).toEqual({ error: "passkey_verification_failed" });

    const options = await post("/auth/passkeys/sign-in/options", {});
    const noChallenge = await post("/auth/passkeys/sign-in/verify", {
      response: authenticator.authenticate(options?.json() as RequestOptions),
    });
    expect(noChallenge?.statusCode).toBe(401);
  });

  it("refuses an unknown passkey", async () => {
    const stranger = new VirtualAuthenticator(origin, rpId);
    const response = await passkeySignIn(stranger);

    expect(response?.statusCode).toBe(401);
    expect(response?.json()).toEqual({ error: "passkey_verification_failed" });
  });

  it("removes a passkey with the password, and it stops working", async () => {
    const { cookie } = await signedInUser();
    const { authenticator } = await registerPasskey(cookie);
    const removed = await app?.inject({
      method: "DELETE",
      url: `/auth/passkeys/${authenticator.id}`,
      headers: { cookie },
      payload: { password },
    });

    expect(removed?.statusCode).toBe(204);
    expect((await passkeySignIn(authenticator))?.statusCode).toBe(401);
  });

  it("does not let one user remove another user's passkey", async () => {
    const owner = await signedInUser();
    const { authenticator } = await registerPasskey(owner.cookie);
    const other = await signedInUser();
    const response = await app?.inject({
      method: "DELETE",
      url: `/auth/passkeys/${authenticator.id}`,
      headers: { cookie: other.cookie },
      payload: { password },
    });

    expect(response?.statusCode).toBe(404);
    expect(response?.json()).toEqual({ error: "passkey_not_found" });
  });
});
