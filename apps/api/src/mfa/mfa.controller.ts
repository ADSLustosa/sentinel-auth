import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common";
import { z } from "zod";
import { ReauthService } from "../auth/reauth.service.ts";
import {
  type ClientRequest,
  type HeaderReply,
  requireSession,
} from "../auth/require-session.ts";
import { PrismaService } from "../database/prisma.service.ts";
import { SessionStore } from "../sessions/session-store.ts";
import { MfaService, type MfaStatus } from "./mfa.service.ts";

// Limites de tamanho em tudo: nada de corpos enormes chegando ao Argon2id.
const passwordBody = z.object({ password: z.string().max(1024) });
const codeBody = z.object({ code: z.string().max(32) });
const passwordAndCodeBody = passwordBody.extend(codeBody.shape);

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new BadRequestException({ error: "invalid_request" });
  }
  return parsed.data;
}

function tooManyAttempts(reply: HeaderReply, retryAfterSeconds: number): never {
  reply.header("retry-after", String(retryAfterSeconds));
  throw new HttpException(
    { error: "too_many_attempts" },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

/**
 * Cadastro do segundo fator. Toda rota exige sessão; as que mudam a segurança
 * da conta pedem a senha de novo, e as que desligam ou trocam algo pedem
 * também um código do segundo fator.
 */
@Controller("auth/mfa")
export class MfaController {
  constructor(
    private readonly mfa: MfaService,
    private readonly reauth: ReauthService,
    private readonly sessions: SessionStore,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  async status(
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<MfaStatus> {
    const session = await requireSession(this.sessions, request, reply);
    return this.mfa.status(session.userId);
  }

  @Post("totp/setup")
  @HttpCode(200)
  async setup(
    @Body() body: unknown,
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<{ secret: string; otpauthUri: string }> {
    const session = await requireSession(this.sessions, request, reply);
    const { password } = parse(passwordBody, body);
    await this.confirmPassword(session.userId, password, reply);
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: session.userId },
      select: { email: true },
    });
    const result = await this.mfa.beginTotpSetup(session.userId, user.email);
    if (result === null) {
      throw new ConflictException({ error: "mfa_already_enabled" });
    }
    // O segredo não pode ficar em cache de navegador nem de proxy.
    reply.header("cache-control", "no-store");
    return result;
  }

  @Post("totp/confirm")
  @HttpCode(200)
  async confirm(
    @Body() body: unknown,
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<{ recoveryCodes: string[] }> {
    const session = await requireSession(this.sessions, request, reply);
    const { code } = parse(codeBody, body);
    const result = await this.mfa.confirmTotp(session.userId, code.trim());
    switch (result.kind) {
      case "no-setup":
        throw new BadRequestException({ error: "mfa_setup_required" });
      case "limited":
        return tooManyAttempts(reply, result.retryAfterSeconds);
      case "invalid":
        throw new BadRequestException({ error: "invalid_mfa_code" });
      case "ok":
        // A segurança da conta mudou: outras sessões abertas caem.
        await this.sessions.revokeOthers(session.userId, session.id);
        reply.header("cache-control", "no-store");
        return { recoveryCodes: result.recoveryCodes };
    }
  }

  @Post("recovery-codes")
  @HttpCode(200)
  async regenerate(
    @Body() body: unknown,
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<{ recoveryCodes: string[] }> {
    const session = await requireSession(this.sessions, request, reply);
    const { password, code } = parse(passwordAndCodeBody, body);
    await this.confirmPassword(session.userId, password, reply);
    await this.confirmSecondFactor(session.userId, code, reply);
    reply.header("cache-control", "no-store");
    return {
      recoveryCodes: await this.mfa.regenerateRecoveryCodes(session.userId),
    };
  }

  @Post("totp/disable")
  @HttpCode(204)
  async disable(
    @Body() body: unknown,
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<void> {
    const session = await requireSession(this.sessions, request, reply);
    const { password, code } = parse(passwordAndCodeBody, body);
    await this.confirmPassword(session.userId, password, reply);
    await this.confirmSecondFactor(session.userId, code, reply);
    await this.mfa.disable(session.userId);
    await this.sessions.revokeOthers(session.userId, session.id);
  }

  private async confirmPassword(
    userId: string,
    password: string,
    reply: HeaderReply,
  ): Promise<void> {
    const result = await this.reauth.confirmPassword(userId, password);
    if (result.kind === "limited") {
      tooManyAttempts(reply, result.retryAfterSeconds);
    }
    if (result.kind === "invalid") {
      throw new UnauthorizedException({ error: "invalid_credentials" });
    }
  }

  private async confirmSecondFactor(
    userId: string,
    code: string,
    reply: HeaderReply,
  ): Promise<void> {
    const result = await this.mfa.verifySecondFactor(userId, code);
    if (result.kind === "limited") {
      tooManyAttempts(reply, result.retryAfterSeconds);
    }
    if (result.kind === "invalid") {
      throw new BadRequestException({ error: "invalid_mfa_code" });
    }
  }
}
