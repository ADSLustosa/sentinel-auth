import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";

/** A mesma imagem do compose.yaml, fixada pelo digest. */
const postgresImage =
  "postgres:18.7-alpine@sha256:160c9d77c84f677c94b26bd4756374f9e5a482a2d225b727776e4d8ad864bf58";

const apiRoot = fileURLToPath(new URL("../..", import.meta.url));

/** Sobe um PostgreSQL 18 vazio e aplica as migrações, como em produção. */
export async function startMigratedPostgres(): Promise<StartedPostgreSqlContainer> {
  const container = await new PostgreSqlContainer(postgresImage).start();

  execFileSync("npx", ["--no-install", "prisma", "migrate", "deploy"], {
    cwd: apiRoot,
    env: { ...process.env, DATABASE_URL: container.getConnectionUri() },
    stdio: "pipe",
  });

  return container;
}
