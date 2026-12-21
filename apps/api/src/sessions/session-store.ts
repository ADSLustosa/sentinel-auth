import { createHash, randomBytes } from "node:crypto";
import type { Valkey } from "iovalkey";
import { z } from "zod";

/** Inatividade e duração máxima de uma sessão, em segundos. */
export interface SessionTimeouts {
  readonly idleSeconds: number;
  readonly absoluteSeconds: number;
}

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
const keyFor = (token: string): string =>
  `session:${createHash("sha256").update(token).digest("base64url")}`;

export class SessionStore {
  constructor(
    private readonly valkey: Valkey,
    private readonly timeouts: SessionTimeouts = defaultTimeouts,
    private readonly now: () => number = Date.now,
  ) {}

  /** Cria uma sessão e devolve o token, que só o navegador vai guardar. */
  async create(userId: string, client: SessionClient): Promise<string> {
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
    // SET com EX é um comando só: a sessão nunca existe sem prazo.
    await this.valkey.set(
      keyFor(token),
      JSON.stringify(session),
      "EX",
      this.timeouts.idleSeconds,
    );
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
    const key = keyFor(token);
    const raw = await this.valkey.get(key);
    if (raw === null) {
      return undefined;
    }
    const parsed = sessionSchema.safeParse(safeJson(raw));
    if (!parsed.success) {
      return undefined;
    }

    const now = this.now();
    const remainingMs =
      parsed.data.createdAt + this.timeouts.absoluteSeconds * 1000 - now;
    if (remainingMs <= 0) {
      await this.valkey.del(key);
      return undefined;
    }
    const session: Session = { ...parsed.data, lastSeenAt: now };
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
    if (TOKEN.test(token)) {
      await this.valkey.del(keyFor(token));
    }
  }
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}
