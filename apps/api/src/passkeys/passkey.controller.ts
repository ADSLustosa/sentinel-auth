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
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { z } from "zod";
import {
  clearedWebauthnCookie,
  deviceCookie,
  readCookie,
  sessionCookie,
  WEBAUTHN_COOKIE,
  webauthnCookie,
} from "../auth/cookies.ts";
import { ReauthService } from "../auth/reauth.service.ts";
import {
  type ClientRequest,
  clientOf,
  type HeaderReply,
  requireSession,
} from "../auth/require-session.ts";
import { SignInService } from "../auth/sign-in.service.ts";
import {
  RateLimitUnavailableError,
  SlidingWindowLimiter,
  type WindowRule,
} from "../rate-limit/sliding-window.ts";
import { SessionStore } from "../sessions/session-store.ts";
import {
  CEREMONY_TTL_SECONDS,
  type ListedPasskey,
  PasskeyService,
} from "./passkey.service.ts";

/** Pedidos de desafio de login sem senha, por IP. */
export const SIGN_IN_OPTIONS_PER_IP: WindowRule = {
  limit: 30,
  windowSeconds: 60,
};

// As respostas do autenticador são validadas pela biblioteca WebAuthn; aqui
// só se garante que são objetos e que o corpo tem tamanho razoável.
const credentialResponse = z.looseObject({ id: z.string().max(1366) });
const passwordBody = z.object({ password: z.string().max(1024) });
const registrationBody = z.object({
  name: z.string().trim().min(1).max(64),
  response: credentialResponse,
});
const signInBody = z.object({ response: credentialResponse });
const PASSKEY_ID = /^[A-Za-z0-9_-]{1,1366}$/;

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new BadRequestException({ error: "invalid_request" });
  }
  return parsed.data;
}

@Controller("auth/passkeys")
export class PasskeyController {
  private readonly logger = new Logger(PasskeyController.name);

  constructor(
    private readonly passkeys: PasskeyService,
    private readonly reauth: ReauthService,
    private readonly sessions: SessionStore,
    private readonly signIn: SignInService,
    private readonly limiter: SlidingWindowLimiter,
  ) {}

  @Get()
  async list(
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<{ passkeys: ListedPasskey[] }> {
    const session = await requireSession(this.sessions, request, reply);
    return { passkeys: await this.passkeys.list(session.userId) };
  }

  @Post("registration/options")
  @HttpCode(200)
  async registrationOptions(
    @Body() body: unknown,
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<PublicKeyCredentialCreationOptionsJSON> {
    const session = await requireSession(this.sessions, request, reply);
    await this.confirmPassword(
      session.userId,
      parse(passwordBody, body).password,
      reply,
    );
    reply.header("cache-control", "no-store");
    return this.passkeys.registrationOptions(session.userId, session.id);
  }

  @Post("registration/verify")
  @HttpCode(201)
  async registrationVerify(
    @Body() body: unknown,
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<{ status: "registered" }> {
    const session = await requireSession(this.sessions, request, reply);
    const { name, response } = parse(registrationBody, body);
    const registered = await this.passkeys.register(
      session.userId,
      session.id,
      name,
      response as unknown as RegistrationResponseJSON,
    );
    if (!registered) {
      throw new BadRequestException({ error: "passkey_verification_failed" });
    }
    // Uma forma nova de entrar na conta: as outras sessões caem.
    await this.sessions.revokeOthers(session.userId, session.id);
    return { status: "registered" };
  }

  @Delete(":id")
  @HttpCode(204)
  async remove(
    @Param("id") id: string,
    @Body() body: unknown,
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<void> {
    const session = await requireSession(this.sessions, request, reply);
    await this.confirmPassword(
      session.userId,
      parse(passwordBody, body).password,
      reply,
    );
    if (
      !PASSKEY_ID.test(id) ||
      !(await this.passkeys.remove(session.userId, id))
    ) {
      throw new NotFoundException({ error: "passkey_not_found" });
    }
    await this.sessions.revokeOthers(session.userId, session.id);
  }

  @Post("sign-in/options")
  @HttpCode(200)
  async signInOptions(
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<PublicKeyCredentialRequestOptionsJSON> {
    const gate = await this.failClosed(() =>
      this.limiter.consume(
        `passkey-options:ip:${request.ip}`,
        SIGN_IN_OPTIONS_PER_IP,
      ),
    );
    if (!gate.allowed) {
      reply.header("retry-after", String(gate.retryAfterSeconds));
      throw new HttpException(
        { error: "too_many_attempts" },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const { token, options } = await this.passkeys.signInOptions();
    reply.header("set-cookie", webauthnCookie(token, CEREMONY_TTL_SECONDS));
    reply.header("cache-control", "no-store");
    return options;
  }

  @Post("sign-in/verify")
  @HttpCode(204)
  async signInVerify(
    @Body() body: unknown,
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<void> {
    const { response } = parse(signInBody, body);
    const token = readCookie(request.headers.cookie, WEBAUTHN_COOKIE);
    const result = await this.failClosed(() =>
      this.signIn.signInWithPasskey(
        async () =>
          token === undefined
            ? null
            : this.passkeys.signIn(
                token,
                response as unknown as AuthenticationResponseJSON,
              ),
        clientOf(request),
      ),
    );
    if (result.kind === "limited") {
      reply.header("retry-after", String(result.retryAfterSeconds));
      throw new HttpException(
        { error: "too_many_attempts" },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (result.kind !== "signed-in") {
      reply.header("set-cookie", clearedWebauthnCookie());
      throw new UnauthorizedException({ error: "passkey_verification_failed" });
    }
    reply.header("set-cookie", [
      clearedWebauthnCookie(),
      sessionCookie(result.token),
      deviceCookie(result.deviceToken),
    ]);
  }

  private async confirmPassword(
    userId: string,
    password: string,
    reply: HeaderReply,
  ): Promise<void> {
    const result = await this.reauth.confirmPassword(userId, password);
    if (result.kind === "limited") {
      reply.header("retry-after", String(result.retryAfterSeconds));
      throw new HttpException(
        { error: "too_many_attempts" },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (result.kind === "invalid") {
      throw new UnauthorizedException({ error: "invalid_credentials" });
    }
  }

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
