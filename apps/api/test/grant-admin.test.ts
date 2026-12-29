import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPrismaClient, grantAdmin } from "../src/cli/grant-admin.ts";
import { startMigratedPostgres } from "./support/postgres.ts";

describe("admin:grant", () => {
  let container: StartedPostgreSqlContainer | undefined;
  let prisma: ReturnType<typeof createPrismaClient>;

  beforeAll(async () => {
    container = await startMigratedPostgres();
    prisma = createPrismaClient(container.getConnectionUri());
  }, 120_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await container?.stop();
  });

  it("grants the admin role to an existing account, by normalized email", async () => {
    await prisma.user.create({ data: { email: "ops@example.com" } });

    expect(await grantAdmin(prisma, "  OPS@example.com ")).toBe(true);
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: "ops@example.com" },
    });
    expect(user.role).toBe("ADMIN");
  });

  it("reports an unknown account without creating one", async () => {
    expect(await grantAdmin(prisma, "nobody@example.com")).toBe(false);
    expect(
      await prisma.user.count({ where: { email: "nobody@example.com" } }),
    ).toBe(0);
  });
});
