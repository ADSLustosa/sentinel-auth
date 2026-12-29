import { createHash, randomBytes } from "node:crypto";
import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import { PrismaService } from "../database/prisma.service.ts";
import { IncidentService } from "../incidents/incident.service.ts";
import { MfaService } from "../mfa/mfa.service.ts";
import { MfaChallengeStore } from "../mfa/mfa-challenge-store.ts";
import { MetricsService } from "../observability/metrics.service.ts";
import {
  SlidingWindowLimiter,
  type WindowRule,
} from "../rate-limit/sliding-window.ts";
import { type RiskAssessment, RiskService } from "../risk/risk.service.ts";
import { SessionStore } from "../sessions/session-store.ts";
import { hashPassword, verifyPassword } from "./password-hasher.ts";
import { MAX_PASSWORD_LENGTH } from "./password-policy.ts";

/** Tentativas de login por IP, certas ou erradas. */
export const PER_IP: WindowRule = { limit: 20, windowSeconds: 60 };

/** Senhas erradas por conta, venham de onde vierem. */
export const PER_ACCOUNT_FAILURES: WindowRule = {
  limit: 5,
  windowSeconds: 15 * 60,
};

/** Falhas no serviço inteiro: acima disso, o modo de defesa liga. */
export const GLOBAL_FAILURES: WindowRule = { limit: 100, windowSeconds: 60 };

/**
 * Limite por IP no modo de defesa. Mesma janela do PER_IP, então usa os mesmos
 * contadores: só o teto muda.
 */
export const DEFENSE_PER_IP: WindowRule = { limit: 5, windowSeconds: 60 };

const GLOBAL_KEY = "sign-in:global-failures";

// A chave usa o SHA-256 do e-mail: o Valkey nunca guarda uma lista de e-mails.
// E-mail inexistente conta igual, para o limite não revelar quais existem.
const accountKey = (email: string): string =>
  `sign-in:account:${createHash("sha256").update(email).digest("base64url")}`;

export type SignInResult =
  | {
      readonly kind: "signed-in";
      readonly token: string;
      readonly deviceToken: string;
    }
  | { readonly kind: "mfa-required"; readonly challengeToken: string }
  | { readonly kind: "invalid" }
  | { readonly kind: "limited"; readonly retryAfterSeconds: number };

export type SecondFactorSignInResult =
  | {
      readonly kind: "signed-in";
      readonly token: string;
      readonly deviceToken: string;
    }
  | { readonly kind: "expired" }
  | { readonly kind: "invalid" }
  | { readonly kind: "limited"; readonly retryAfterSeconds: number };

/** De onde veio a tentativa: vai para login_events (e, depois, para o risco). */
export interface SignInClient {
  readonly ipAddress: string;
  readonly userAgent: string | undefined;
  /** Cookie de aparelho, se veio: um sinal do motor de risco. */
  readonly deviceToken?: string | undefined;
}

@Injectable()
export class SignInService implements OnModuleInit {
  // Hash de uma senha aleatória que ninguém conhece, gerado na subida.
  private dummyHash = "";
  private readonly log = new Logger(SignInService.name);
  // Um alerta por minuto por instância, para não inundar o log num ataque.
  private lastAlertAt = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionStore,
    private readonly limiter: SlidingWindowLimiter,
    private readonly mfa: MfaService,
    private readonly challenges: MfaChallengeStore,
    private readonly risk: RiskService,
    private readonly incidents: IncidentService,
    private readonly metrics: MetricsService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.dummyHash = await hashPassword(randomBytes(32).toString("base64url"));
  }

  /**
   * Confere os limites, depois e-mail e senha, registra a tentativa e, se der
   * certo, abre uma sessão. Credenciais inválidas não dizem se o erro foi no
   * e-mail ou na senha.
   */
  async signIn(
    email: string,
    rawPassword: string,
    client: SignInClient,
  ): Promise<SignInResult> {
    // Muitas contas falhando ao mesmo tempo é a assinatura de credential
    // stuffing: o limite por IP aperta enquanto o pico durar.
    const failures = await this.limiter.peek(GLOBAL_KEY, GLOBAL_FAILURES);
    if (!failures.allowed) {
      this.alertDefenseMode();
    }

    // Antes de tudo: uma tentativa barrada não gasta Argon2id nem banco.
    const byIp = await this.limiter.consume(
      `sign-in:ip:${client.ipAddress}`,
      failures.allowed ? PER_IP : DEFENSE_PER_IP,
    );
    if (!byIp.allowed) {
      return this.limited(byIp.retryAfterSeconds, client);
    }
    // Só confere: quem conta as falhas da conta é a senha errada, lá embaixo.
    const account = accountKey(email);
    const byAccount = await this.limiter.peek(account, PER_ACCOUNT_FAILURES);
    if (!byAccount.allowed) {
      return this.limited(byAccount.retryAfterSeconds, client);
    }

    // Mesma normalização do cadastro: "４２" e "42" são a mesma senha.
    const password = rawPassword.normalize("NFKC");
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, passwordCredential: { select: { hash: true } } },
    });
    const stored = user?.passwordCredential?.hash;

    let valid = false;
    // Acima do teto nenhuma senha foi cadastrada: nem gasta o Argon2id.
    if ([...password].length <= MAX_PASSWORD_LENGTH) {
      // Sem conta, confere contra o hash descartável: o Argon2id roda do mesmo
      // jeito e o tempo de resposta não revela quais e-mails existem.
      const matches = await verifyPassword(password, stored ?? this.dummyHash);
      valid = matches && stored !== undefined;
    }

    if (!valid || user === null) {
      await this.recordAttempt(user?.id ?? null, client, "FAILED");
      await Promise.all([
        this.limiter.add(account, PER_ACCOUNT_FAILURES),
        this.limiter.add(GLOBAL_KEY, GLOBAL_FAILURES),
      ]);
      return { kind: "invalid" };
    }

    // Senha certa: o motor de risco decide o próximo passo.
    const assessment = await this.risk.assess({
      userId: user.id,
      ipAddress: client.ipAddress,
      deviceToken: client.deviceToken,
      defenseMode: !failures.allowed,
    });
    if (assessment.decision === "BLOCK") {
      // Mesma resposta de uma senha errada: o bloqueio não confirma a senha.
      await this.recordAttempt(user.id, client, "BLOCKED", assessment);
      await this.limiter.add(account, PER_ACCOUNT_FAILURES);
      await this.incidents.record(user.id, "RISK_BLOCK");
      return { kind: "invalid" };
    }
    // Conta com MFA: a sessão só abre depois do código, qualquer que seja o
    // risco. Sem MFA, um pedido de step-up não tem como ser atendido: o login
    // passa, mas o motivo fica registrado para o painel de segurança.
    if (assessment.decision === "STEP_UP") {
      await this.incidents.record(user.id, "RISK_STEP_UP");
    }
    if (await this.mfa.isEnabled(user.id)) {
      await this.recordAttempt(user.id, client, "MFA_PENDING", assessment);
      return {
        kind: "mfa-required",
        challengeToken: await this.challenges.create(user.id),
      };
    }
    const recorded =
      assessment.decision === "STEP_UP"
        ? {
            ...assessment,
            reasons: [...assessment.reasons, "no_second_factor"],
          }
        : assessment;
    await this.recordAttempt(user.id, client, "SUCCEEDED", recorded);
    return this.openSession(user.id, client);
  }

  /**
   * Segunda etapa: confere o código do desafio aberto pela senha. O desafio
   * conta tentativas e vale uma vez; os códigos errados também contam no
   * limite da conta, entre desafios.
   */
  async completeSecondFactor(
    challengeToken: string,
    code: string,
    client: SignInClient,
  ): Promise<SecondFactorSignInResult> {
    const userId = await this.challenges.attempt(challengeToken);
    if (userId === null) {
      return { kind: "expired" };
    }
    const result = await this.mfa.verifySecondFactor(userId, code);
    if (result.kind === "limited") {
      return result;
    }
    if (result.kind === "invalid") {
      await this.recordAttempt(userId, client, "MFA_FAILED");
      await this.incidents.record(userId, "MFA_FAILURES");
      return { kind: "invalid" };
    }
    // Duas requisições com o mesmo desafio: só a primeira abre sessão.
    if (!(await this.challenges.consume(challengeToken))) {
      return { kind: "expired" };
    }
    await this.recordAttempt(userId, client, "SUCCEEDED");
    return this.openSession(userId, client);
  }

  /**
   * Login com passkey: o limite por IP vale aqui também, e a tentativa fica
   * registrada como qualquer outra. `verify` confere a assinatura e devolve o
   * dono da passkey, ou null.
   */
  async signInWithPasskey(
    verify: () => Promise<string | null>,
    client: SignInClient,
  ): Promise<SignInResult> {
    const byIp = await this.limiter.consume(
      `sign-in:ip:${client.ipAddress}`,
      PER_IP,
    );
    if (!byIp.allowed) {
      return this.limited(byIp.retryAfterSeconds, client);
    }
    const userId = await verify();
    await this.recordAttempt(userId, client, userId ? "SUCCEEDED" : "FAILED");
    if (userId === null) {
      return { kind: "invalid" };
    }
    return this.openSession(userId, client);
  }

  /** Abre a sessão e lembra o aparelho (devolve o cookie de aparelho). */
  private async openSession(
    userId: string,
    client: SignInClient,
  ): Promise<{ kind: "signed-in"; token: string; deviceToken: string }> {
    const token = await this.sessions.create(userId, {
      ipAddress: client.ipAddress,
      userAgent: client.userAgent ?? null,
    });
    const deviceToken = await this.risk.rememberDevice(
      userId,
      client.deviceToken,
    );
    return { kind: "signed-in", token, deviceToken };
  }

  private async recordAttempt(
    userId: string | null,
    client: SignInClient,
    outcome: "SUCCEEDED" | "FAILED" | "MFA_PENDING" | "MFA_FAILED" | "BLOCKED",
    risk?: RiskAssessment,
  ): Promise<void> {
    this.metrics.increment("sentinel_sign_in_attempts_total", { outcome });
    if (risk !== undefined) {
      this.metrics.increment("sentinel_risk_decisions_total", {
        decision: risk.decision,
      });
    }
    await this.prisma.loginEvent.create({
      data: {
        userId,
        ipAddress: client.ipAddress,
        // exactOptionalPropertyTypes: "sem valor" no banco é null, não undefined.
        userAgent: client.userAgent ?? null,
        outcome,
        ...(risk === undefined
          ? {}
          : {
              riskScore: risk.score,
              riskReasons: risk.reasons,
              riskDecision: risk.decision,
            }),
      },
    });
  }

  /**
   * Registra a tentativa barrada e devolve o resultado. Sem buscar a conta:
   * durante um ataque, cada tentativa barrada custa uma única escrita.
   */
  private async limited(
    retryAfterSeconds: number,
    client: SignInClient,
  ): Promise<SignInResult> {
    this.metrics.increment("sentinel_sign_in_attempts_total", {
      outcome: "RATE_LIMITED",
    });
    await this.prisma.loginEvent.create({
      data: {
        userId: null,
        ipAddress: client.ipAddress,
        userAgent: client.userAgent ?? null,
        outcome: "RATE_LIMITED",
      },
    });
    return { kind: "limited", retryAfterSeconds };
  }

  private alertDefenseMode(): void {
    const now = Date.now();
    if (now - this.lastAlertAt >= 60_000) {
      this.lastAlertAt = now;
      // Sem e-mails nem IPs no log: só o fato, para quem estiver de plantão.
      this.log.warn(
        "Sign-in failure spike: defense mode on (credential stuffing suspected)",
      );
    }
  }
}
