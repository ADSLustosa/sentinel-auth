import { z } from "zod";

export const configSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  HOST: z.ipv4().default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  // Sem valor padrão: um padrão esconderia uma configuração esquecida.
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
});

export type AppConfig = z.infer<typeof configSchema>;

export function loadConfig(
  env: Readonly<Record<string, string | undefined>>,
): AppConfig {
  const result = configSchema.safeParse(env);

  if (!result.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(result.error)}`);
  }

  return result.data;
}

/**
 * Token de injeção da configuração validada. AppConfig é um tipo, e tipos
 * somem na compilação; o Nest precisa de um valor concreto para achar o provider.
 */
export const APP_CONFIG = Symbol("APP_CONFIG");
