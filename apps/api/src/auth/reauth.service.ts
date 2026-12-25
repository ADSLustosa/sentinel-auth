import { Injectable } from "@nestjs/common";
import { PrismaService } from "../database/prisma.service.ts";
import {
  SlidingWindowLimiter,
  type WindowRule,
} from "../rate-limit/sliding-window.ts";
import { verifyPassword } from "./password-hasher.ts";
import { MAX_PASSWORD_LENGTH } from "./password-policy.ts";

/** Senhas erradas em confirmações de identidade, por usuário. */
export const REAUTH_FAILURES: WindowRule = { limit: 5, windowSeconds: 15 * 60 };

export type ReauthResult =
  | { readonly kind: "ok" }
  | { readonly kind: "invalid" }
  | { readonly kind: "limited"; readonly retryAfterSeconds: number };

/**
 * Pede a senha de novo antes de mudanças sensíveis (ligar ou desligar o MFA,
 * trocar códigos de recuperação). Uma sessão roubada, sozinha, não basta para
 * mexer na segurança da conta.
 */
@Injectable()
export class ReauthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limiter: SlidingWindowLimiter,
  ) {}

  async confirmPassword(
    userId: string,
    rawPassword: string,
  ): Promise<ReauthResult> {
    const key = `reauth:${userId}`;
    const before = await this.limiter.peek(key, REAUTH_FAILURES);
    if (!before.allowed) {
      return { kind: "limited", retryAfterSeconds: before.retryAfterSeconds };
    }
    const password = rawPassword.normalize("NFKC");
    const credential = await this.prisma.passwordCredential.findUnique({
      where: { userId },
      select: { hash: true },
    });
    const valid =
      credential !== null &&
      [...password].length <= MAX_PASSWORD_LENGTH &&
      (await verifyPassword(password, credential.hash));
    if (!valid) {
      await this.limiter.add(key, REAUTH_FAILURES);
      return { kind: "invalid" };
    }
    return { kind: "ok" };
  }
}
