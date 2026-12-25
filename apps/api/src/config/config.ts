import { z } from "zod";

// http só é aceito no próprio computador (testes, espelho local da base).
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** URL inválida passa: o z.url() que vem antes já reportou o erro. */
const httpsOrLoopback = (value: string): boolean => {
  const url = URL.parse(value);
  return (
    url === null ||
    url.protocol === "https:" ||
    LOOPBACK_HOSTS.has(url.hostname)
  );
};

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
  // Origem do front-end (esquema + host + porta). POSTs de outra origem levam
  // 403. Sem padrão: cada ambiente tem a sua.
  APP_ORIGIN: z
    .url({ protocol: /^https?$/ })
    .refine(httpsOrLoopback, {
      message: "must use https (http only on a loopback host)",
    })
    .refine(
      (value) => {
        const url = URL.parse(value);
        return url === null || url.href === `${url.origin}/`;
      },
      { message: "must be an origin, without path, query or fragment" },
    )
    .transform((value) => new URL(value).origin),
  // Base da API Pwned Passwords; aponte para um espelho próprio, se houver.
  PWNED_PASSWORDS_URL: z
    .url({ protocol: /^https?$/ })
    .refine(httpsOrLoopback, {
      message: "must use https (http only on a loopback host)",
    })
    .transform((value) => value.replace(/\/+$/, ""))
    .default("https://api.pwnedpasswords.com"),
  // Chave AES-256 (32 bytes em base64) que cifra os segredos TOTP no banco.
  // Sem padrão: gere com `openssl rand -base64 32` e guarde fora do banco.
  MFA_ENCRYPTION_KEY: z
    .string()
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, { message: "must be base64" })
    .transform((value) => Buffer.from(value, "base64"))
    .refine((key) => key.length === 32, { message: "must decode to 32 bytes" }),
  // Nome que o app autenticador mostra ao lado da conta. Sem ":" (separador
  // do rótulo no otpauth URI).
  MFA_ISSUER: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[^:]+$/, { message: "must not contain a colon" })
    .default("sentinel-auth"),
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
