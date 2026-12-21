import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password-hasher.ts";
import { PrismaService } from "../src/database/prisma.service.ts";
import { startMigratedPostgres } from "./support/postgres.ts";
import { startTestApp } from "./support/test-app.ts";
import { type StartedValkey, startValkey } from "./support/valkey.ts";

const password = "correct horse battery staple 42";
const cleared =
  "__Host-session=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0";

interface ListedSession {
  readonly id: string;
  readonly createdAt: string;
  readonly lastSeenAt: string;
  readonly ipAddress: string;
  readonly userAgent: string | null;
  readonly current: boolean;
}

describe("GET /auth/sessions and DELETE /auth/sessions", () => {
  let container: StartedPostgreSqlContainer | undefined;
  let valkey: StartedValkey | undefined;
  let app: NestFastifyApplication | undefined;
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
    hash = await hashPassword(password);
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await Promise.all([container?.stop(), valkey?.container.stop()]);
  });

  /** Cada teste usa um usuário próprio: as sessões de um não contam no outro. */
  const newUser = async (): Promise<string> => {
    users += 1;
    const email = `user-${users}@example.com`;
    await app?.get(PrismaService).user.create({
      data: { email, passwordCredential: { create: { hash } } },
    });
    return email;
  };

  /** Faz login com um User-Agent e devolve o cookie da sessão. */
  const signIn = async (email: string, userAgent: string): Promise<string> => {
    const response = await app?.inject({
      method: "POST",
      url: "/auth/sign-in",
      payload: { email, password },
      headers: { "user-agent": userAgent },
    });
    const token = /^__Host-session=([A-Za-z0-9_-]{43});/.exec(
      String(response?.headers["set-cookie"]),
    )?.[1];
    if (token === undefined) {
      throw new Error(`sign-in failed with ${response?.statusCode}`);
    }
    return `__Host-session=${token}`;
  };

  const call = (method: "GET" | "DELETE", url: string, cookie?: string) =>
    app?.inject({
      method,
      url,
      headers: cookie === undefined ? {} : { cookie },
    });

  const list = async (cookie: string): Promise<ListedSession[]> =>
    (await call("GET", "/auth/sessions", cookie))?.json().sessions;

  const isSignedIn = async (cookie: string): Promise<boolean> =>
    (await call("GET", "/auth/session", cookie))?.statusCode === 200;

  it("answers 401 to every route without a session", async () => {
    for (const [method, url] of [
      ["GET", "/auth/sessions"],
      ["DELETE", "/auth/sessions"],
      ["DELETE", "/auth/sessions/AAAAAAAAAAAAAAAAAAAAAA"],
    ] as const) {
      const response = await call(method, url);

      expect(response?.statusCode, `${method} ${url}`).toBe(401);
      expect(response?.json()).toEqual({ error: "unauthenticated" });
    }
  });

  it("lists the sessions newest first, marks the current one and never shows a token", async () => {
    const email = await newUser();
    const laptop = await signIn(email, "laptop-browser");
    const phone = await signIn(email, "phone-browser");

    const response = await call("GET", "/auth/sessions", phone);

    expect(response?.statusCode).toBe(200);
    const sessions: ListedSession[] = response?.json().sessions;
    expect(sessions.map((s) => [s.userAgent, s.current])).toEqual([
      ["phone-browser", true],
      ["laptop-browser", false],
    ]);
    for (const session of sessions) {
      expect(session.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
      expect(session.ipAddress).toBe("127.0.0.1");
      expect(new Date(session.createdAt).toISOString()).toBe(session.createdAt);
      expect(new Date(session.lastSeenAt).toISOString()).toBe(
        session.lastSeenAt,
      );
    }
    for (const cookie of [laptop, phone]) {
      expect(response?.body).not.toContain(cookie.split("=")[1]);
    }
  });

  it("revokes another session by its ID and keeps the current one", async () => {
    const email = await newUser();
    const laptop = await signIn(email, "laptop-browser");
    const phone = await signIn(email, "phone-browser");
    const laptopId = (await list(phone)).find((s) => !s.current)?.id;

    const response = await call("DELETE", `/auth/sessions/${laptopId}`, phone);

    expect(response?.statusCode).toBe(204);
    expect(response?.headers["set-cookie"]).toBeUndefined();
    expect(await isSignedIn(laptop)).toBe(false);
    expect(await isSignedIn(phone)).toBe(true);
  });

  it("revoking the current session works like signing out", async () => {
    const email = await newUser();
    const phone = await signIn(email, "phone-browser");
    const currentId = (await list(phone))[0]?.id;

    const response = await call("DELETE", `/auth/sessions/${currentId}`, phone);

    expect(response?.statusCode).toBe(204);
    expect(response?.headers["set-cookie"]).toBe(cleared);
    expect(await isSignedIn(phone)).toBe(false);
  });

  it("answers 404 to another user's session and leaves it alone", async () => {
    const alice = await signIn(await newUser(), "alice-browser");
    const bob = await signIn(await newUser(), "bob-browser");
    const bobId = (await list(bob))[0]?.id;

    const response = await call("DELETE", `/auth/sessions/${bobId}`, alice);

    expect(response?.statusCode).toBe(404);
    expect(response?.json()).toEqual({ error: "session_not_found" });
    expect(await isSignedIn(bob)).toBe(true);
  });

  it("answers the same 404 to an unknown or malformed ID", async () => {
    const phone = await signIn(await newUser(), "phone-browser");

    for (const id of ["B".repeat(22), "not-an-id"]) {
      const response = await call("DELETE", `/auth/sessions/${id}`, phone);

      expect(response?.statusCode, id).toBe(404);
      expect(response?.json()).toEqual({ error: "session_not_found" });
    }
  });

  it("signs out every other session and keeps the current one", async () => {
    const email = await newUser();
    const laptop = await signIn(email, "laptop-browser");
    const tablet = await signIn(email, "tablet-browser");
    const phone = await signIn(email, "phone-browser");

    const response = await call("DELETE", "/auth/sessions", phone);

    expect(response?.statusCode).toBe(204);
    expect(response?.headers["set-cookie"]).toBeUndefined();
    expect(await isSignedIn(laptop)).toBe(false);
    expect(await isSignedIn(tablet)).toBe(false);
    expect((await list(phone)).map((s) => s.userAgent)).toEqual([
      "phone-browser",
    ]);
  });
});
