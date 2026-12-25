import type { Valkey } from "iovalkey";
import { z } from "zod";

/** Quantas tentativas cabem em quantos segundos. */
export interface WindowRule {
  readonly limit: number;
  readonly windowSeconds: number;
}

/** O Valkey não respondeu: sem os contadores, o limite não pode ser conferido. */
export class RateLimitUnavailableError extends Error {
  override readonly name = "RateLimitUnavailableError";
}

export interface LimitDecision {
  readonly allowed: boolean;
  /** Segundos até a próxima tentativa caber; 0 quando já cabe. */
  readonly retryAfterSeconds: number;
}

type Mode = "consume" | "peek" | "add";

// Roda inteiro dentro do Valkey: ler, decidir e contar acontecem num passo só,
// sem corrida entre duas instâncias da API. KEYS[1] é o prefixo do contador;
// ARGV: agora (ms), janela (ms), limite e modo.
const SCRIPT = `
-- Janela deslizante aproximada: a janela anterior conta com peso proporcional
-- ao quanto dela ainda cabe nos últimos window ms.
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local mode = ARGV[4]

local current = math.floor(now / window)
local elapsed = now - current * window
local currKey = KEYS[1] .. ":" .. current
local prevKey = KEYS[1] .. ":" .. (current - 1)
local curr = tonumber(redis.call("GET", currKey) or "0")
local prev = tonumber(redis.call("GET", prevKey) or "0")
local count = prev * (window - elapsed) / window + curr

local allowed = count < limit
if mode == "add" or (mode == "consume" and allowed) then
  redis.call("INCR", currKey)
  redis.call("PEXPIRE", currKey, window * 2)
end
if allowed then
  return {1, 0}
end

-- Quanto falta para a contagem ficar abaixo do limite.
local wait
if curr < limit then
  wait = (window - elapsed) - (limit - curr) * window / prev
else
  wait = (window - elapsed) + window * (1 - limit / curr)
end
return {0, math.max(1, math.ceil(wait))}
`;

// O script devolve {permitido (1 ou 0), espera em ms}.
const replySchema = z.tuple([z.number(), z.number()]);

/**
 * Limite por janela deslizante aproximada: a janela anterior entra na conta
 * com peso proporcional ao quanto dela ainda cai nos últimos N segundos. Evita
 * o estouro na virada da janela fixa (fim de uma + começo da outra).
 */
export class SlidingWindowLimiter {
  constructor(
    private readonly valkey: Valkey,
    private readonly now: () => number = Date.now,
  ) {}

  /** Confere e, se couber, conta esta tentativa. Uma tentativa barrada não conta. */
  consume(key: string, rule: WindowRule): Promise<LimitDecision> {
    return this.run(key, rule, "consume");
  }

  /** Só confere, sem contar. */
  peek(key: string, rule: WindowRule): Promise<LimitDecision> {
    return this.run(key, rule, "peek");
  }

  /** Conta sem conferir: para algo que já aconteceu, como uma senha errada. */
  async add(key: string, rule: WindowRule): Promise<void> {
    await this.run(key, rule, "add");
  }

  private async run(
    key: string,
    rule: WindowRule,
    mode: Mode,
  ): Promise<LimitDecision> {
    let raw: unknown;
    try {
      raw = await this.valkey.eval(
        SCRIPT,
        1,
        `rate:${key}`,
        this.now(),
        rule.windowSeconds * 1000,
        rule.limit,
        mode,
      );
    } catch (error) {
      // Um erro com nome próprio: quem chama decide o que fazer (o login
      // responde 503), sem confundir com um bug qualquer (500).
      throw new RateLimitUnavailableError("Rate limit check failed", {
        cause: error,
      });
    }
    const reply = replySchema.parse(raw);
    return {
      allowed: reply[0] === 1,
      retryAfterSeconds: Math.ceil(reply[1] / 1000),
    };
  }
}
