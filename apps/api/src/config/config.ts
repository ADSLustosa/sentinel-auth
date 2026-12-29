import { isIP } from "node:net";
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

/** "10.0.0.0/8", "192.0.2.10" ou "2001:db8::/32". */
function isIpOrCidr(value: string): boolean {
  const [address = "", prefix, ...rest] = value.split("/");
  const family = isIP(address);
  if (family === 0 || rest.length > 0) return false;
  if (prefix === undefined) return true;
  const bits = Number(prefix);
  return /^\d{1,3}$/.test(prefix) && bits <= (family === 4 ? 32 : 128);
}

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
  // Domínio das passkeys (RP ID). Sem valor, vale o host da APP_ORIGIN. Pode
  // ser o domínio registrável acima dele (ex.: example.com para
  // app.example.com), nunca outro domínio: o navegador recusaria.
  WEBAUTHN_RP_ID: z
    .string()
    .regex(
      /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/,
      {
        message: "must be a lowercase host name",
      },
    )
    .optional(),
  // Camada 2 do motor de risco (modelo ONNX). "off" deixa só as regras.
  ANOMALY_MODEL: z.enum(["on", "off"]).default("on"),
  // Camada 3: analista de incidentes com a Claude API. Sem chave, desligado.
  // A chave nunca aparece em mensagens de erro.
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  ANTHROPIC_MODEL: z
    .string()
    .regex(/^[a-z0-9.-]{1,64}$/)
    .default("claude-haiku-5-5"),
  ANTHROPIC_BASE_URL: z
    .url({ protocol: /^https?$/ })
    .refine(httpsOrLoopback, {
      message: "must use https (http only on a loopback host)",
    })
    .transform((value) => value.replace(/\/+$/, ""))
    .default("https://api.anthropic.com"),
  // Proxies reversos confiáveis (IPs ou CIDRs separados por vírgula). Só
  // deles o X-Forwarded-For é aceito; sem valor, vale o IP da conexão.
  TRUST_PROXY: z
    .string()
    .transform((value) => value.split(",").map((part) => part.trim()))
    .refine((parts) => parts.length > 0 && parts.every(isIpOrCidr), {
      message: "must be a comma-separated list of IPs or CIDRs",
    })
    .optional(),
  // Token do /metrics (Prometheus). Sem valor, a rota não existe.
  METRICS_TOKEN: z.string().min(32).optional(),
});

export type AppConfig = z.infer<typeof configSchema>;

/** RP ID efetivo das passkeys: o configurado ou o host da APP_ORIGIN. */
export const webauthnRpId = (config: AppConfig): string =>
  config.WEBAUTHN_RP_ID ?? new URL(config.APP_ORIGIN).hostname;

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
