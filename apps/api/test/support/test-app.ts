import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createApp } from "../../src/app.ts";
import { loadConfig } from "../../src/config/config.ts";

/** Nenhum banco escuta na porta 1: a API sobe, mas o banco nunca responde. */
export const unreachableDatabaseUrl = "postgresql://test:test@127.0.0.1:1/test";

/**
 * Por padrão a consulta de senhas vazadas também aponta para a porta 1:
 * nenhum teste chega à API real pela internet sem pedir.
 */
export async function startTestApp(
  databaseUrl = unreachableDatabaseUrl,
  env: Readonly<Record<string, string>> = {},
): Promise<NestFastifyApplication> {
  const config = loadConfig({
    DATABASE_URL: databaseUrl,
    PWNED_PASSWORDS_URL: "http://127.0.0.1:1",
    ...env,
  });
  const app = await createApp(config, { logger: false });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}
