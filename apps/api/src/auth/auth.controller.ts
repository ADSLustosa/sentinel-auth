import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { z } from "zod";
import { RateLimitUnavailableError } from "../rate-limit/sliding-window.ts";
import { type Session, SessionStore } from "../sessions/session-store.ts";
import { BreachCheckUnavailableError } from "./breached-password.ts";
import {
  clearedSessionCookie,
  readCookie,
  SESSION_COOKIE,
  sessionCookie,
} from "./cookies.ts";
import { type SignInResult, SignInService } from "./sign-in.service.ts";
import { type SignUpOutcome, SignUpService } from "./sign-up.service.ts";

// O e-mail chega normalizado ao banco, como o CHECK da tabela users exige.
// Cadastro e login usam o mesmo formato de corpo.
const credentialsBody = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  password: z.string(),
});

// Só o que estas rotas usam da requisição e da resposta do Fastify.
interface ClientRequest {
  readonly ip: string;
  readonly headers: {
    readonly "user-agent"?: string;
    readonly cookie?: string;
  };
}

interface HeaderReply {
  header(name: string, value: string): unknown;
}

// ID público de sessão: 16 bytes em base64url.
const SESSION_ID = /^[A-Za-z0-9_-]{22}$/;

/** Uma sessão como a lista mostra: sem token, com datas em ISO 8601. */
interface ListedSession {
  readonly id: string;
  readonly createdAt: string;
  readonly lastSeenAt: string;
  readonly ipAddress: string;
  readonly userAgent: string | null;
  readonly current: boolean;
}

@Controller("auth")
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly signUpService: SignUpService,
    private readonly signInService: SignInService,
    private readonly sessions: SessionStore,
  ) {}

  @Post("sign-up")
  @HttpCode(202)
  async signUp(@Body() body: unknown): Promise<{ status: "accepted" }> {
    const parsed = credentialsBody.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ error: "invalid_request" });
    }

    let outcome: SignUpOutcome;
    try {
      outcome = await this.signUpService.signUp(
        parsed.data.email,
        parsed.data.password,
      );
    } catch (error) {
      if (error instanceof BreachCheckUnavailableError) {
        // Fail closed: sem a consulta, nenhuma conta é criada.
        this.logger.warn("Breached password check unavailable");
        throw new ServiceUnavailableException({
          error: "breach_check_unavailable",
        });
      }
      throw error;
    }

    if (outcome !== "accepted") {
      throw new BadRequestException({ error: outcome });
    }
    return { status: "accepted" };
  }

  @Post("sign-in")
  @HttpCode(204)
  async signIn(
    @Body() body: unknown,
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<void> {
    const parsed = credentialsBody.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ error: "invalid_request" });
    }

    let result: SignInResult;
    try {
      result = await this.signInService.signIn(
        parsed.data.email,
        parsed.data.password,
        {
          ipAddress: request.ip,
          // A coluna aceita até 512 caracteres; o cabeçalho pode ser maior.
          userAgent: request.headers["user-agent"]?.slice(0, 512),
        },
      );
    } catch (error) {
      if (error instanceof RateLimitUnavailableError) {
        // Fail closed: sem os contadores, nenhuma senha é conferida. Senão,
        // derrubar o Valkey liberaria tentativas ilimitadas.
        this.logger.warn("Rate limiter unavailable");
        throw new ServiceUnavailableException({
          error: "rate_limit_unavailable",
        });
      }
      throw error;
    }
    if (result.kind === "limited") {
      // Retry-After diz ao cliente quando tentar de novo, em segundos.
      reply.header("retry-after", String(result.retryAfterSeconds));
      throw new HttpException(
        { error: "too_many_attempts" },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (result.kind === "invalid") {
      throw new UnauthorizedException({ error: "invalid_credentials" });
    }
    reply.header("set-cookie", sessionCookie(result.token));
  }

  @Get("session")
  async session(
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<{ userId: string }> {
    const session = await this.requireSession(request, reply);
    return { userId: session.userId };
  }

  @Get("sessions")
  async listSessions(
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<{ sessions: ListedSession[] }> {
    const current = await this.requireSession(request, reply);
    const sessions = await this.sessions.list(current.userId);
    return {
      sessions: sessions.map((session) => ({
        id: session.id,
        createdAt: new Date(session.createdAt).toISOString(),
        lastSeenAt: new Date(session.lastSeenAt).toISOString(),
        ipAddress: session.ipAddress,
        userAgent: session.userAgent,
        current: session.id === current.id,
      })),
    };
  }

  @Delete("sessions/:id")
  @HttpCode(204)
  async revokeSession(
    @Param("id") id: string,
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<void> {
    const current = await this.requireSession(request, reply);
    // ID de outro usuário, inexistente ou malformado: a mesma resposta, para
    // não revelar quais IDs existem.
    if (
      !SESSION_ID.test(id) ||
      !(await this.sessions.revoke(current.userId, id))
    ) {
      throw new NotFoundException({ error: "session_not_found" });
    }
    if (id === current.id) {
      // Revogar a própria sessão é sair: o navegador também esquece o cookie.
      reply.header("set-cookie", clearedSessionCookie());
    }
  }

  @Delete("sessions")
  @HttpCode(204)
  async revokeOtherSessions(
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<void> {
    const current = await this.requireSession(request, reply);
    for (const session of await this.sessions.list(current.userId)) {
      if (session.id !== current.id) {
        await this.sessions.revoke(current.userId, session.id);
      }
    }
  }

  @Post("sign-out")
  @HttpCode(204)
  async signOut(
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<void> {
    const token = readCookie(request.headers.cookie, SESSION_COOKIE);
    if (token !== undefined) {
      // Apagar só o cookie não basta: uma cópia do token continuaria valendo.
      await this.sessions.destroy(token);
    }
    // Sempre 204 com o cookie apagado: sair duas vezes não é erro.
    reply.header("set-cookie", clearedSessionCookie());
  }

  /**
   * A sessão do cookie, com o uso registrado, ou 401. Um cookie que não vale
   * mais (expirado, revogado, plantado ou repetido) é apagado do navegador,
   * para ele parar de mandá-lo.
   */
  private async requireSession(
    request: ClientRequest,
    reply: HeaderReply,
  ): Promise<Session> {
    const token = readCookie(request.headers.cookie, SESSION_COOKIE);
    const session =
      token === undefined ? undefined : await this.sessions.resolve(token);
    if (session === undefined) {
      if (request.headers.cookie?.includes(`${SESSION_COOKIE}=`)) {
        reply.header("set-cookie", clearedSessionCookie());
      }
      throw new UnauthorizedException({ error: "unauthenticated" });
    }
    return session;
  }
}
