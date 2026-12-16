import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createApp } from "../../src/app.ts";
import { loadConfig } from "../../src/config/config.ts";

/** Nenhum banco escuta na porta 1: a API sobe, mas o banco nunca responde. */
export const unreachableDatabaseUrl = "postgresql://test:test@127.0.0.1:1/test";

export async function startTestApp(
  databaseUrl = unreachableDatabaseUrl,
): Promise<NestFastifyApplication> {
  const config = loadConfig({ DATABASE_URL: databaseUrl });
  const app = await createApp(config, { logger: false });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}
