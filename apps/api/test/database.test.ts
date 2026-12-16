import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "../src/database/prisma.service.ts";
import { startMigratedPostgres } from "./support/postgres.ts";
import { startTestApp } from "./support/test-app.ts";

const uuidV7 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("with a migrated PostgreSQL 18", () => {
  let container: StartedPostgreSqlContainer | undefined;
  let app: NestFastifyApplication | undefined;
  let prisma: PrismaService;

  beforeAll(async () => {
    container = await startMigratedPostgres();
    app = await startTestApp(container.getConnectionUri());
    prisma = app.get(PrismaService);
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await container?.stop();
  });

  it("GET /health/ready answers 200 when the database answers", async () => {
    const response = await app?.inject({ method: "GET", url: "/health/ready" });

    expect(response?.statusCode).toBe(200);
    expect(response?.json()).toEqual({ status: "ok" });
  });

  it("lets PostgreSQL generate version 7 UUIDs", async () => {
    const user = await prisma.user.create({
      data: { email: "alice@example.com" },
    });

    expect(user.id).toMatch(uuidV7);
  });

  it("rejects an email that is not normalized", async () => {
    await expect(
      prisma.user.create({ data: { email: "Bob@Example.com" } }),
    ).rejects.toThrow(/users_email_normalized_check/);
  });

  it("rejects a password hash that is not Argon2id, atomically", async () => {
    await expect(
      prisma.user.create({
        data: {
          email: "carol@example.com",
          passwordCredential: { create: { hash: "hunter2" } },
        },
      }),
    ).rejects.toThrow(/password_credentials_hash_argon2id_check/);

    expect(
      await prisma.user.count({ where: { email: "carol@example.com" } }),
    ).toBe(0);
  });
});
