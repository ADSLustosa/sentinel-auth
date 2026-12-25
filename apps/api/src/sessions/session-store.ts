import { createHash, randomBytes } from "node:crypto";
import type { Valkey } from "iovalkey";
import { z } from "zod";

/** Inatividade e duração máxima de uma sessão, em segundos. */
export interface SessionTimeouts {
  readonly idleSeconds: number;
  readonly absoluteSeconds: number;
}

/** Sessões simultâneas por usuário: um login além disso encerra a mais antiga. */
export const MAX_SESSIONS = 10;

/** 30 min de inatividade e 8 h no total (faixas da OWASP). */
export const defaultTimeouts: SessionTimeouts = {
  idleSeconds: 30 * 60,
  absoluteSeconds: 8 * 60 * 60,
};

const sessionSchema = z.object({
  // ID público: aparece na lista de sessões; não tem relação com o token.
  id: z.string(),
  userId: z.string(),
  createdAt: z.number(),
  lastSeenAt: z.number(),
  ipAddress: z.string(),
  userAgent: z.string().nullable(),
});

export type Session = z.infer<typeof sessionSchema>;

/** De onde veio o login que abriu a sessão. */
export interface SessionClient {
  readonly ipAddress: string;
  readonly userAgent: string | null;
}

// 32 bytes aleatórios em base64url: sempre 43 caracteres.
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

// O Valkey guarda só o SHA-256 do token: uma cópia dos dados não vira sessões.
const hashOf = (token: string): string =>
  createHash("sha256").update(token).digest("base64url");
const sessionKey = (hash: string): string => `session:${hash}`;

// Índice por usuário: um hash do Valkey com ID público → hash do token.
const indexKey = (userId: string): string => `user-sessions:${userId}`;

export class SessionStore {
  constructor(
    private readonly valkey: Valkey,
    private readonly timeouts: SessionTimeouts = defaultTimeouts,
    private readonly now: () => number = Date.now,
    private readonly maxSessions: number = MAX_SESSIONS,
  ) {}

  /** Cria uma sessão e devolve o token, que só o navegador vai guardar. */
  async create(userId: string, client: SessionClient): Promise<string> {
    // Abre espaço antes: no teto, saem as sessões mais antigas.
    const live = await this.list(userId);
    for (const old of live.slice(this.maxSessions - 1)) {
      await this.revoke(userId, old.id);
    }

    const token = randomBytes(32).toString("base64url");
    const now = this.now();
    const session: Session = {
      id: randomBytes(16).toString("base64url"),
      userId,
      createdAt: now,
      lastSeenAt: now,
      ipAddress: client.ipAddress,
      userAgent: client.userAgent,
    };
    const hash = hashOf(token);
    // MULTI: sessão e índice são gravados juntos ou nenhum dos dois. O SET com
    // EX nunca deixa a sessão sem prazo, e o índice vive no máximo o que uma
    // sessão nova pode viver.
    const results = await this.valkey
      .multi()
      .set(
        sessionKey(hash),
        JSON.stringify(session),
        "EX",
        this.timeouts.idleSeconds,
      )
      .hset(indexKey(userId), session.id, hash)
      .expire(indexKey(userId), this.timeouts.absoluteSeconds)
      .exec();
    if (results === null || results.some(([error]) => error !== null)) {
      throw new Error("Could not store the session");
    }
    return token;
  }

  /**
   * Devolve a sessão do token, registra o uso e renova o prazo de inatividade,
   * sem passar do limite total. Token malformado, desconhecido ou expirado:
   * undefined.
   */
  async resolve(token: string): Promise<Session | undefined> {
    if (!TOKEN.test(token)) {
      return undefined;
    }
    const key = sessionKey(hashOf(token));
    const parsed = parseSession(await this.valkey.get(key));
    if (parsed === undefined) {
      return undefined;
    }

    const now = this.now();
    const remainingMs =
      parsed.createdAt + this.timeouts.absoluteSeconds * 1000 - now;
    if (remainingMs <= 0) {
      await this.valkey.del(key);
      await this.valkey.hdel(indexKey(parsed.userId), parsed.id);
      return undefined;
    }
    const session: Session = { ...parsed, lastSeenAt: now };
    // Um SET com EX grava o último uso e o novo prazo no mesmo comando.
    await this.valkey.set(
      key,
      JSON.stringify(session),
      "EX",
      Math.min(this.timeouts.idleSeconds, Math.ceil(remainingMs / 1000)),
    );
    return session;
  }

  /** Encerra a sessão no servidor: o token deixa de valer em qualquer lugar. */
  async destroy(token: string): Promise<void> {
    if (!TOKEN.test(token)) {
      return;
    }
    const key = sessionKey(hashOf(token));
    const session = parseSession(await this.valkey.get(key));
    await this.valkey.del(key);
    if (session !== undefined) {
      await this.valkey.hdel(indexKey(session.userId), session.id);
    }
  }

  /**
   * Sessões ativas do usuário, da mais nova para a mais antiga. Entradas do
   * índice cuja sessão já expirou são removidas no caminho.
   */
  async list(userId: string): Promise<Session[]> {
    const index = indexKey(userId);
    const entries = Object.entries(await this.valkey.hgetall(index));
    if (entries.length === 0) {
      return [];
    }
    const raws = await this.valkey.mget(
      entries.map(([, hash]) => sessionKey(hash)),
    );

    const sessions: Session[] = [];
    const stale: string[] = [];
    for (const [position, [id]] of entries.entries()) {
      const session = parseSession(raws[position] ?? null);
      // A sessão precisa ser deste usuário e ter este ID: o índice não manda.
      if (session?.userId === userId && session.id === id) {
        sessions.push(session);
      } else {
        stale.push(id);
      }
    }
    if (stale.length > 0) {
      await this.valkey.hdel(index, ...stale);
    }
    return sessions.sort((a, b) => b.createdAt - a.createdAt);
  }

  /**
   * Encerra uma sessão do usuário pelo ID público. Devolve false se o ID não
   * for de uma sessão dele.
   */
  async revoke(userId: string, id: string): Promise<boolean> {
    const index = indexKey(userId);
    const hash = await this.valkey.hget(index, id);
    if (hash === null) {
      return false;
    }
    await this.valkey.del(sessionKey(hash));
    await this.valkey.hdel(index, id);
    return true;
  }

  /**
   * Encerra todas as sessões do usuário, menos a indicada (a atual). Usado
   * quando a segurança da conta muda: um invasor com outra sessão aberta perde
   * o acesso.
   */
  async revokeOthers(userId: string, keepId: string | null): Promise<void> {
    for (const session of await this.list(userId)) {
      if (session.id !== keepId) {
        await this.revoke(userId, session.id);
      }
    }
  }
}

function parseSession(raw: string | null): Session | undefined {
  if (raw === null) {
    return undefined;
  }
  const parsed = sessionSchema.safeParse(safeJson(raw));
  return parsed.success ? parsed.data : undefined;
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}
