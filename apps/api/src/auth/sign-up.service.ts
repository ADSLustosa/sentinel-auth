import { Inject, Injectable } from "@nestjs/common";
import { PrismaService } from "../database/prisma.service.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { hashPassword } from "./password-hasher.ts";
import { checkPasswordPolicy } from "./password-policy.ts";

/** Responde se a senha está numa base de vazamentos. */
export type IsBreached = (password: string) => Promise<boolean>;

/** Token de injeção da verificação de senha vazada (é uma função, não uma classe). */
export const BREACH_CHECKER = Symbol("BREACH_CHECKER");

export type SignUpOutcome =
  | "accepted"
  | "password_too_short"
  | "password_too_long"
  | "password_breached";

@Injectable()
export class SignUpService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(BREACH_CHECKER) private readonly isBreached: IsBreached,
  ) {}

  /**
   * Cria a conta. Um e-mail já cadastrado devolve "accepted" do mesmo jeito,
   * depois de pagar o mesmo custo (consulta e hash): nem a resposta nem o
   * tempo revelam quais e-mails têm conta.
   * Lança BreachCheckUnavailableError se a base de vazamentos não responder.
   */
  async signUp(email: string, rawPassword: string): Promise<SignUpOutcome> {
    const policy = checkPasswordPolicy(rawPassword);
    if (!policy.ok) {
      return policy.reason === "too_short"
        ? "password_too_short"
        : "password_too_long";
    }

    if (await this.isBreached(policy.password)) {
      return "password_breached";
    }

    const hash = await hashPassword(policy.password);
    try {
      await this.prisma.user.create({
        data: { email, passwordCredential: { create: { hash } } },
      });
    } catch (error) {
      // P2002: violação de UNIQUE, ou seja, o e-mail já existe.
      const duplicate =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002";
      if (!duplicate) {
        throw error;
      }
    }
    return "accepted";
  }
}
