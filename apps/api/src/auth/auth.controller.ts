import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Logger,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { z } from "zod";
import { BreachCheckUnavailableError } from "./breached-password.ts";
import { sessionCookie } from "./cookies.ts";
import { SignInService } from "./sign-in.service.ts";
import { type SignUpOutcome, SignUpService } from "./sign-up.service.ts";

// O e-mail chega normalizado ao banco, como o CHECK da tabela users exige.
// Cadastro e login usam o mesmo formato de corpo.
const credentialsBody = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  password: z.string(),
});

// Só o que o login usa da requisição e da resposta do Fastify.
interface ClientRequest {
  readonly ip: string;
  readonly headers: { readonly "user-agent"?: string };
}

interface HeaderReply {
  header(name: string, value: string): unknown;
}

@Controller("auth")
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly signUpService: SignUpService,
    private readonly signInService: SignInService,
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

    const token = await this.signInService.signIn(
      parsed.data.email,
      parsed.data.password,
      {
        ipAddress: request.ip,
        // A coluna aceita até 512 caracteres; o cabeçalho pode ser maior.
        userAgent: request.headers["user-agent"]?.slice(0, 512),
      },
    );
    if (token === undefined) {
      throw new UnauthorizedException({ error: "invalid_credentials" });
    }
    reply.header("set-cookie", sessionCookie(token));
  }
}
