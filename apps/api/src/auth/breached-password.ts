import { createHash } from "node:crypto";

/** Assinatura mínima do fetch: permite injetar um falso nos testes. */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface BreachCheckerOptions {
  readonly fetch?: FetchLike;
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
}

/** A consulta não pôde ser feita: rede, timeout, HTTP de erro ou resposta inválida. */
export class BreachCheckUnavailableError extends Error {
  override readonly name = "BreachCheckUnavailableError";
}

// Cada linha da resposta: 35 hexadecimais (o resto do SHA-1) e a contagem.
const RANGE_LINE = /^[0-9A-F]{35}:\d+$/;

/**
 * Consulta a Pwned Passwords por k-anonimato: só os 5 primeiros caracteres
 * do SHA-1 saem do servidor; a comparação do restante é feita aqui.
 */
export function createBreachChecker(options: BreachCheckerOptions = {}) {
  const fetchFn = options.fetch ?? fetch;
  const baseUrl = options.baseUrl ?? "https://api.pwnedpasswords.com";
  const timeoutMs = options.timeoutMs ?? 2_000;

  return async function isBreached(password: string): Promise<boolean> {
    const digest = createHash("sha1")
      .update(password, "utf8")
      .digest("hex")
      .toUpperCase();
    const prefix = digest.slice(0, 5);
    const suffix = digest.slice(5);

    let body: string;
    try {
      const response = await fetchFn(`${baseUrl}/range/${prefix}`, {
        headers: { "Add-Padding": "true", "User-Agent": "sentinel-auth" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      body = await response.text();
    } catch (cause) {
      throw new BreachCheckUnavailableError("Breach check request failed", {
        cause,
      });
    }

    const lines = body.split(/\r?\n/).filter((line) => line !== "");
    if (lines.length === 0 || !lines.every((line) => RANGE_LINE.test(line))) {
      throw new BreachCheckUnavailableError("Malformed breach check response");
    }

    // Entradas de preenchimento (Add-Padding) vêm com contagem 0.
    return lines.some((line) => {
      const [hashSuffix, count] = line.split(":");
      return hashSuffix === suffix && Number(count) > 0;
    });
  };
}
