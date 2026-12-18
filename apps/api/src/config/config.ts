import { z } from "zod";

// http só é aceito no próprio computador (testes, espelho local da base).
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export const configSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  HOST: z.ipv4().default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  // Sem valor padrão: um padrão esconderia uma configuração esquecida.
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  // Sessões. Também sem padrão e com senha: nunca exibida. rediss:// = TLS.
  VALKEY_URL: z.url({ protocol: /^rediss?$/ }),
  // Base da API Pwned Passwords; aponte para um espelho próprio, se houver.
  PWNED_PASSWORDS_URL: z
    .url({ protocol: /^https?$/ })
    .refine(
      (value) => {
        const url = URL.parse(value);
        // URL inválida: o z.url() acima já reportou o erro.
        return (
          url === null ||
          url.protocol === "https:" ||
          LOOPBACK_HOSTS.has(url.hostname)
        );
      },
      { message: "must use https (http only on a loopback host)" },
    )
    .transform((value) => value.replace(/\/+$/, ""))
    .default("https://api.pwnedpasswords.com"),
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
