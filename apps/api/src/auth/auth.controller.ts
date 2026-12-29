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
import { PrismaService } from "../database/prisma.service.ts";
import { CHALLENGE_TTL_SECONDS } from "../mfa/mfa-challenge-store.ts";
import { RateLimitUnavailableError } from "../rate-limit/sliding-window.ts";
import { SessionStore } from "../sessions/session-store.ts";
import { BreachCheckUnavailableError } from "./breached-password.ts";
import {
  clearedMfaCookie,
  clearedSessionCookie,
  deviceCookie,
  MFA_COOKIE,
  mfaChallengeCookie,
  readCookie,
  SESSION_COOKIE,
  sessionCookie,
} from "./cookies.ts";
import {
  type ClientRequest,
  clientOf,
  type HeaderReply,
  requireSession,
  type StatusReply,
} from "./require-session.ts";
import {
  type SecondFactorSignInResult,
  type SignInResult,
  SignInService,
} from "./sign-in.service.ts";
import { type SignUpOutcome, SignUpService } from "./sign-up.service.ts";

// O e-mail chega normalizado ao banco, como o CHECK da tabela users exige.
// Cadastro e login usam o mesmo formato de corpo.
const credentialsBody = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  password: z.string(),
});

/** Uma tentativa de login como o próprio usuário a vê. */
interface ActivityEvent {
  readonly createdAt: string;
  readonly ipAddress: string;
  readonly userAgent: string | null;
  readonly outcome: string;
  readonly riskScore: number | null;
  readonly riskDecision: string | null;
  readonly riskReasons: string[];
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
    private readonly prisma: PrismaService,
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
    @Res({ passthrough: true }) reply: StatusReply,
  ): Promise<{ status: "mfa_required" } | undefined> {
    const parsed = credentialsBody.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ error: "invalid_request" });
    }

    const result: SignInResult = await this.failClosed(() =>
      this.signInService.signIn(
        parsed.data.email,
        parsed.data.password,
        clientOf(request),
      ),
    );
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
    if (result.kind === "mfa-required") {
      // Nenhuma sessão ainda: só o cookie do desafio, que vive 5 minutos.
      reply.header(
        "set-cookie",
        mfaChallengeCookie(result.challengeToken, CHALLENGE_TTL_SECONDS),
      );
      reply.code(202);
      return { status: "mfa_required" };
    }
    reply.header("set-cookie", [
      sessionCookie(result.token),
      deviceCookie(result.deviceToken),
    ]);
    return undefined;
  }

  @Post("mfa/verify")
  @HttpCode(204)
  async verifySecondFactor(
    @Body() body: unknown,
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<void> {
    const parsed = z.object({ code: z.string().max(32) }).safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ error: "invalid_request" });
    }
    const challenge = readCookie(request.headers.cookie, MFA_COOKIE);
    const result: SecondFactorSignInResult =
      challenge === undefined
        ? { kind: "expired" }
        : await this.failClosed(() =>
            this.signInService.completeSecondFactor(
              challenge,
              parsed.data.code,
              clientOf(request),
            ),
          );
    switch (result.kind) {
      case "expired":
        reply.header("set-cookie", clearedMfaCookie());
        throw new UnauthorizedException({ error: "mfa_challenge_expired" });
      case "limited":
        reply.header("retry-after", String(result.retryAfterSeconds));
        throw new HttpException(
          { error: "too_many_attempts" },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      case "invalid":
        throw new UnauthorizedException({ error: "invalid_mfa_code" });
      case "signed-in":
        reply.header("set-cookie", [
          clearedMfaCookie(),
          sessionCookie(result.token),
          deviceCookie(result.deviceToken),
        ]);
    }
  }

  @Get("session")
  async session(
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<{ userId: string }> {
    const session = await requireSession(this.sessions, request, reply);
    return { userId: session.userId };
  }

  @Get("me")
  async me(
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<{
    id: string;
    email: string;
    role: string;
    totp: boolean;
    passkeys: number;
  }> {
    const session = await requireSession(this.sessions, request, reply);
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: session.userId },
      select: {
        id: true,
        email: true,
        role: true,
        totpCredential: { select: { confirmedAt: true } },
        _count: { select: { passkeys: true } },
      },
    });
    return {
      id: user.id,
      email: user.email,
      role: user.role,
      totp: user.totpCredential?.confirmedAt != null,
      passkeys: user._count.passkeys,
    };
  }

  @Get("activity")
  async activity(
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<{ events: ActivityEvent[] }> {
    const session = await requireSession(this.sessions, request, reply);
    const rows = await this.prisma.loginEvent.findMany({
      where: { userId: session.userId },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        createdAt: true,
        ipAddress: true,
        userAgent: true,
        outcome: true,
        riskScore: true,
        riskDecision: true,
        riskReasons: true,
      },
    });
    return {
      events: rows.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  @Get("sessions")
  async listSessions(
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<{ sessions: ListedSession[] }> {
    const current = await requireSession(this.sessions, request, reply);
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
    const current = await requireSession(this.sessions, request, reply);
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
    const current = await requireSession(this.sessions, request, reply);
    await this.sessions.revokeOthers(current.userId, current.id);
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
   * Fail closed: sem os contadores do rate limit, nenhuma senha ou código é
   * conferido. Senão, derrubar o Valkey liberaria tentativas ilimitadas.
   */
  private async failClosed<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (error) {
      if (error instanceof RateLimitUnavailableError) {
        this.logger.warn("Rate limiter unavailable");
        throw new ServiceUnavailableException({
          error: "rate_limit_unavailable",
        });
      }
      throw error;
    }
  }
}
