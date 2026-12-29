import { createHash, randomBytes } from "node:crypto";
import type { Valkey } from "iovalkey";

/** Quanto tempo o usuário tem para digitar o código depois da senha. */
export const CHALLENGE_TTL_SECONDS = 300;
/** Tentativas de código por desafio; depois disso, senha de novo. */
export const CHALLENGE_MAX_ATTEMPTS = 5;

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const keyOf = (token: string): string =>
  `mfa-challenge:${createHash("sha256").update(token).digest("base64url")}`;

/**
 * O desafio entre a senha e o segundo fator. Guarda só o SHA-256 do token,
 * expira sozinho, conta tentativas e vale uma vez.
 */
export class MfaChallengeStore {
  constructor(private readonly valkey: Valkey) {}

  async create(userId: string): Promise<string> {
    const token = randomBytes(32).toString("base64url");
    const results = await this.valkey
      .multi()
      .hset(keyOf(token), "userId", userId, "attempts", "0")
      .expire(keyOf(token), CHALLENGE_TTL_SECONDS)
      .exec();
    if (results === null || results.some(([error]) => error !== null)) {
      throw new Error("Could not store the MFA challenge");
    }
    return token;
  }

  /**
   * Conta uma tentativa e devolve o usuário do desafio, ou null se o desafio
   * não existe, expirou ou estourou as tentativas (aí ele é apagado).
   */
  async attempt(token: string): Promise<string | null> {
    if (!TOKEN.test(token)) {
      return null;
    }
    const key = keyOf(token);
    const results = await this.valkey
      .multi()
      .hincrby(key, "attempts", 1)
      .hget(key, "userId")
      .exec();
    const attempts = Number(results?.[0]?.[1]);
    const userId = results?.[1]?.[1];
    if (typeof userId !== "string") {
      // HINCRBY numa chave inexistente cria a chave, sem prazo: apaga.
      await this.valkey.del(key);
      return null;
    }
    if (attempts > CHALLENGE_MAX_ATTEMPTS) {
      await this.valkey.del(key);
      return null;
    }
    return userId;
  }

  /** Gasta o desafio. Devolve false se outra requisição já o gastou. */
  async consume(token: string): Promise<boolean> {
    return TOKEN.test(token) && (await this.valkey.del(keyOf(token))) === 1;
  }
}
