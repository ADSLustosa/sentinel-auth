import { UnauthorizedException } from "@nestjs/common";
import type { Session, SessionStore } from "../sessions/session-store.ts";
import {
  clearedSessionCookie,
  DEVICE_COOKIE,
  readCookie,
  SESSION_COOKIE,
} from "./cookies.ts";

// Só o que as rotas usam da requisição e da resposta do Fastify.
export interface ClientRequest {
  readonly ip: string;
  readonly headers: {
    readonly "user-agent"?: string;
    readonly cookie?: string;
  };
}

export interface HeaderReply {
  header(name: string, value: string | string[]): unknown;
}

/** Resposta em que a rota também escolhe o status (o padrão vem de @HttpCode). */
export interface StatusReply extends HeaderReply {
  code(statusCode: number): unknown;
}

/**
 * A sessão do cookie, com o uso registrado, ou 401. Um cookie que não vale
 * mais (expirado, revogado, plantado ou repetido) é apagado do navegador,
 * para ele parar de mandá-lo.
 */
export async function requireSession(
  sessions: SessionStore,
  request: ClientRequest,
  reply: HeaderReply,
): Promise<Session> {
  const token = readCookie(request.headers.cookie, SESSION_COOKIE);
  const session =
    token === undefined ? undefined : await sessions.resolve(token);
  if (session === undefined) {
    if (request.headers.cookie?.includes(`${SESSION_COOKIE}=`)) {
      reply.header("set-cookie", clearedSessionCookie());
    }
    throw new UnauthorizedException({ error: "unauthenticated" });
  }
  return session;
}

/** Quem fez a requisição: IP, User-Agent (até 512) e o cookie de aparelho. */
export const clientOf = (request: ClientRequest) => ({
  ipAddress: request.ip,
  userAgent: userAgentOf(request),
  deviceToken: readCookie(request.headers.cookie, DEVICE_COOKIE),
});

/** User-Agent como a coluna aceita: até 512 caracteres. */
export const userAgentOf = (request: ClientRequest): string | undefined =>
  request.headers["user-agent"]?.slice(0, 512);
