import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createApp } from "../../src/app.ts";
import { loadConfig } from "../../src/config/config.ts";

/** Nenhum banco escuta na porta 1: a API sobe, mas o banco nunca responde. */
export const unreachableDatabaseUrl = "postgresql://test:test@127.0.0.1:1/test";

/**
 * Por padrão o Valkey e a consulta de senhas vazadas também apontam para a
 * porta 1: nenhum teste depende deles nem chega à internet sem pedir.
 */
export async function startTestApp(
  databaseUrl = unreachableDatabaseUrl,
  env: Readonly<Record<string, string>> = {},
): Promise<NestFastifyApplication> {
  const config = loadConfig({
    DATABASE_URL: databaseUrl,
    VALKEY_URL: "redis://127.0.0.1:1",
    APP_ORIGIN: "http://localhost:5173",
    PWNED_PASSWORDS_URL: "http://127.0.0.1:1",
    // Chave de teste, obviamente falsa: 32 bytes iguais.
    MFA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    // Sem o modelo de anomalia, as notas de risco são só as das regras e os
    // testes conferem valores exatos. Os testes do modelo ligam com "on".
    ANOMALY_MODEL: "off",
    ...env,
  });
  const app = await createApp(config, { logger: false });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}
