import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Logger,
  Post,
  ServiceUnavailableException,
} from "@nestjs/common";
import { z } from "zod";
import { BreachCheckUnavailableError } from "./breached-password.ts";
import { type SignUpOutcome, SignUpService } from "./sign-up.service.ts";

// O e-mail chega normalizado ao banco, como o CHECK da tabela users exige.
const signUpBody = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  password: z.string(),
});

@Controller("auth")
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(private readonly signUpService: SignUpService) {}

  @Post("sign-up")
  @HttpCode(202)
  async signUp(@Body() body: unknown): Promise<{ status: "accepted" }> {
    const parsed = signUpBody.safeParse(body);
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
}
