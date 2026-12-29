import { Inject, Injectable } from "@nestjs/common";
import { APP_CONFIG, type AppConfig } from "../config/config.ts";
import { PrismaService } from "../database/prisma.service.ts";
import {
  SlidingWindowLimiter,
  type WindowRule,
} from "../rate-limit/sliding-window.ts";
import { encodeBase32 } from "./base32.ts";
import {
  hashRecoveryCode,
  newRecoveryCodes,
  normalizeRecoveryCode,
} from "./recovery-codes.ts";
import { SecretBox } from "./secret-box.ts";
import { newTotpSecret, otpauthUri, verifyTotp } from "./totp.ts";

/** Códigos de segundo fator errados, por usuário: 5 a cada 15 minutos. */
export const MFA_FAILURES: WindowRule = { limit: 5, windowSeconds: 15 * 60 };

export interface MfaStatus {
  readonly totp: boolean;
  readonly recoveryCodesRemaining: number;
}

export type SecondFactorResult =
  | { readonly kind: "ok"; readonly method: "totp" | "recovery_code" }
  | { readonly kind: "invalid" }
  | { readonly kind: "limited"; readonly retryAfterSeconds: number };

/** Cadastro e verificação do segundo fator: TOTP e códigos de recuperação. */
@Injectable()
export class MfaService {
  private readonly box: SecretBox;

  constructor(
    private readonly prisma: PrismaService,
    private readonly limiter: SlidingWindowLimiter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.box = new SecretBox(config.MFA_ENCRYPTION_KEY);
  }

  async status(userId: string): Promise<MfaStatus> {
    const [credential, remaining] = await Promise.all([
      this.prisma.totpCredential.findUnique({
        where: { userId },
        select: { confirmedAt: true },
      }),
      this.prisma.recoveryCode.count({ where: { userId, usedAt: null } }),
    ]);
    const totp = credential?.confirmedAt != null;
    return { totp, recoveryCodesRemaining: totp ? remaining : 0 };
  }

  async isEnabled(userId: string): Promise<boolean> {
    return (await this.status(userId)).totp;
  }

  /**
   * Gera um segredo novo, ainda não confirmado (substitui um cadastro
   * abandonado). Devolve null se o MFA já estiver ligado.
   */
  async beginTotpSetup(
    userId: string,
    email: string,
  ): Promise<{ secret: string; otpauthUri: string } | null> {
    if (await this.isEnabled(userId)) {
      return null;
    }
    const secret = newTotpSecret();
    const sealed = this.box.seal(secret, userId);
    await this.prisma.totpCredential.upsert({
      where: { userId },
      create: { userId, secret: sealed },
      update: { secret: sealed, confirmedAt: null, lastUsedStep: null },
    });
    return {
      secret: encodeBase32(secret),
      otpauthUri: otpauthUri({
        issuer: this.config.MFA_ISSUER,
        account: email,
        secret,
      }),
    };
  }

  /**
   * Confirma o cadastro com um código do app e devolve os códigos de
   * recuperação (mostrados uma única vez).
   */
  async confirmTotp(
    userId: string,
    code: string,
  ): Promise<
    | { kind: "ok"; recoveryCodes: string[] }
    | { kind: "no-setup" }
    | Exclude<SecondFactorResult, { kind: "ok" }>
  > {
    const pending = await this.prisma.totpCredential.findUnique({
      where: { userId },
    });
    if (pending === null || pending.confirmedAt !== null) {
      return { kind: "no-setup" };
    }
    const gate = await this.limiter.peek(this.failureKey(userId), MFA_FAILURES);
    if (!gate.allowed) {
      return { kind: "limited", retryAfterSeconds: gate.retryAfterSeconds };
    }
    const step = verifyTotp(this.box.open(pending.secret, userId), code);
    if (step === null) {
      await this.limiter.add(this.failureKey(userId), MFA_FAILURES);
      return { kind: "invalid" };
    }
    const recoveryCodes = newRecoveryCodes();
    // Tudo ou nada: o MFA só liga junto com os códigos de recuperação.
    await this.prisma.$transaction([
      this.prisma.totpCredential.update({
        where: { userId },
        data: { confirmedAt: new Date(), lastUsedStep: BigInt(step) },
      }),
      this.prisma.recoveryCode.deleteMany({ where: { userId } }),
      this.prisma.recoveryCode.createMany({
        data: recoveryCodes.map((c) => ({
          userId,
          codeHash: hashRecoveryCode(normalizeRecoveryCode(c) ?? ""),
        })),
      }),
    ]);
    return { kind: "ok", recoveryCodes };
  }

  /**
   * Confere um código do app (6 dígitos) ou um código de recuperação. Cada
   * código vale uma vez: o TOTP guarda o último passo aceito, e o código de
   * recuperação é marcado como usado. As duas marcações são atômicas, então
   * duas requisições simultâneas com o mesmo código não passam juntas.
   */
  async verifySecondFactor(
    userId: string,
    code: string,
  ): Promise<SecondFactorResult> {
    const gate = await this.limiter.peek(this.failureKey(userId), MFA_FAILURES);
    if (!gate.allowed) {
      return { kind: "limited", retryAfterSeconds: gate.retryAfterSeconds };
    }
    const method = await this.check(userId, code.trim());
    if (method === null) {
      await this.limiter.add(this.failureKey(userId), MFA_FAILURES);
      return { kind: "invalid" };
    }
    return { kind: "ok", method };
  }

  /** Troca todos os códigos de recuperação. */
  async regenerateRecoveryCodes(userId: string): Promise<string[]> {
    const recoveryCodes = newRecoveryCodes();
    await this.prisma.$transaction([
      this.prisma.recoveryCode.deleteMany({ where: { userId } }),
      this.prisma.recoveryCode.createMany({
        data: recoveryCodes.map((c) => ({
          userId,
          codeHash: hashRecoveryCode(normalizeRecoveryCode(c) ?? ""),
        })),
      }),
    ]);
    return recoveryCodes;
  }

  /** Desliga o MFA: apaga o segredo e os códigos de recuperação. */
  async disable(userId: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.recoveryCode.deleteMany({ where: { userId } }),
      this.prisma.totpCredential.deleteMany({ where: { userId } }),
    ]);
  }

  private async check(
    userId: string,
    code: string,
  ): Promise<"totp" | "recovery_code" | null> {
    if (/^\d{6}$/.test(code)) {
      const credential = await this.prisma.totpCredential.findUnique({
        where: { userId },
      });
      if (credential?.confirmedAt == null) {
        return null;
      }
      const step = verifyTotp(this.box.open(credential.secret, userId), code);
      if (step === null) {
        return null;
      }
      const claimed = await this.prisma.totpCredential.updateMany({
        where: {
          userId,
          OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: BigInt(step) } }],
        },
        data: { lastUsedStep: BigInt(step) },
      });
      return claimed.count === 1 ? "totp" : null;
    }
    const normalized = normalizeRecoveryCode(code);
    if (normalized === null || !(await this.isEnabled(userId))) {
      return null;
    }
    const used = await this.prisma.recoveryCode.updateMany({
      where: { userId, codeHash: hashRecoveryCode(normalized), usedAt: null },
      data: { usedAt: new Date() },
    });
    return used.count === 1 ? "recovery_code" : null;
  }

  private failureKey(userId: string): string {
    return `mfa-failures:${userId}`;
  }
}
