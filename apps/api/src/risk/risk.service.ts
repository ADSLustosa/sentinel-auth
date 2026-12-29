import { createHash, randomBytes } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { PrismaService } from "../database/prisma.service.ts";
import {
  decide,
  type RiskDecision,
  type RiskSignals,
  scoreRules,
} from "./rules.ts";

/** Quanto tempo uma rede usada com sucesso continua "conhecida". */
const KNOWN_NETWORK_DAYS = 90;
/** Janela das falhas recentes que pesam no risco. */
const RECENT_FAILURES_MINUTES = 15;

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const hashOf = (token: string): string =>
  createHash("sha256").update(token).digest("base64url");

export interface RiskAssessment {
  readonly score: number;
  readonly reasons: string[];
  readonly decision: RiskDecision;
}

/** Contexto da tentativa que o motor usa. */
export interface RiskContext {
  readonly userId: string;
  readonly ipAddress: string;
  readonly deviceToken: string | undefined;
  readonly defenseMode: boolean;
}

/**
 * Modelo de anomalia plugável (Etapa 9). Devolve uma nota de 0 a 1, ou null
 * se não puder avaliar. Nunca deve lançar erro: o login não pode depender dele.
 */
export interface AnomalyScorer {
  score(context: RiskContext, signals: RiskSignals): Promise<number | null>;
}

export const ANOMALY_SCORER = Symbol("ANOMALY_SCORER");

/** Coleta os sinais de uma tentativa com senha certa e decide. */
@Injectable()
export class RiskService {
  private anomaly: AnomalyScorer | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /** Liga o modelo de anomalia; sem ele, só as regras decidem. */
  useAnomalyScorer(scorer: AnomalyScorer | null): void {
    this.anomaly = scorer;
  }

  async assess(context: RiskContext): Promise<RiskAssessment> {
    const since = new Date(Date.now() - RECENT_FAILURES_MINUTES * 60_000);
    const [history, device, network, failures] = await Promise.all([
      this.prisma.loginEvent.count({
        where: { userId: context.userId, outcome: "SUCCEEDED" },
        take: 1,
      }),
      context.deviceToken !== undefined && TOKEN.test(context.deviceToken)
        ? this.prisma.knownDevice.count({
            where: {
              userId: context.userId,
              deviceHash: hashOf(context.deviceToken),
            },
          })
        : Promise.resolve(0),
      this.knownNetwork(context.userId, context.ipAddress),
      this.prisma.loginEvent.count({
        where: {
          userId: context.userId,
          outcome: { in: ["FAILED", "MFA_FAILED"] },
          createdAt: { gte: since },
        },
      }),
    ]);
    const base: RiskSignals = {
      hasHistory: history > 0,
      knownDevice: device > 0,
      knownNetwork: network,
      recentFailures: failures,
      defenseMode: context.defenseMode,
      anomaly: null,
    };
    const anomaly = await this.scoreAnomaly(context, base);
    const { score, reasons } = scoreRules({ ...base, anomaly });
    return { score, reasons: [...reasons], decision: decide(score) };
  }

  /**
   * Lembra o aparelho deste usuário e devolve o token do cookie (o mesmo, se
   * já era válido; um novo, se não havia).
   */
  async rememberDevice(
    userId: string,
    deviceToken: string | undefined,
  ): Promise<string> {
    const token =
      deviceToken !== undefined && TOKEN.test(deviceToken)
        ? deviceToken
        : randomBytes(32).toString("base64url");
    const deviceHash = hashOf(token);
    await this.prisma.knownDevice.upsert({
      where: { userId_deviceHash: { userId, deviceHash } },
      create: { userId, deviceHash },
      update: { lastSeen: new Date() },
    });
    return token;
  }

  private async knownNetwork(userId: string, ip: string): Promise<boolean> {
    // Mesma rede: /24 no IPv4, /48 no IPv6. Parâmetros sempre ligados ($1,
    // $2), nunca concatenados na consulta.
    const rows = await this.prisma.$queryRaw<{ known: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM login_events
        WHERE user_id = ${userId}::uuid
          AND outcome = 'SUCCEEDED'
          AND created_at > now() - make_interval(days => ${KNOWN_NETWORK_DAYS})
          AND ip_address <<= network(set_masklen(
            ${ip}::inet,
            CASE WHEN family(${ip}::inet) = 4 THEN 24 ELSE 48 END
          ))
      ) AS known`;
    return rows[0]?.known === true;
  }

  private async scoreAnomaly(
    context: RiskContext,
    signals: RiskSignals,
  ): Promise<number | null> {
    if (this.anomaly === null) {
      return null;
    }
    try {
      return await this.anomaly.score(context, signals);
    } catch {
      return null;
    }
  }
}
