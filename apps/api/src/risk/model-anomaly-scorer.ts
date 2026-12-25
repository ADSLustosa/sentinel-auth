import { Inject, Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import { APP_CONFIG, type AppConfig } from "../config/config.ts";
import { PrismaService } from "../database/prisma.service.ts";
import { buildFeatures, typicalHourOf } from "./anomaly-features.ts";
import { OnnxAnomalyModel } from "./onnx-anomaly-model.ts";
import type { AnomalyScorer, RiskContext } from "./risk.service.ts";
import { RiskService } from "./risk.service.ts";
import type { RiskSignals } from "./rules.ts";

const HOUR_MS = 3_600_000;
/** Quantos logins recentes definem o hábito do usuário. */
const HABIT_WINDOW = 30;

const utcHour = (date: Date): number =>
  date.getUTCHours() + date.getUTCMinutes() / 60;

/** Prefixo de rede: /24 no IPv4, /48 (3 grupos) no IPv6. */
export function networkOf(ip: string): string {
  if (!ip.includes(":")) {
    return ip.split(".").slice(0, 3).join(".");
  }
  const [head = "", tail = ""] = ip.toLowerCase().split("::");
  const left = head === "" ? [] : head.split(":");
  const right = tail === "" ? [] : tail.split(":");
  const groups = ip.includes("::")
    ? [...left, ...Array(8 - left.length - right.length).fill("0"), ...right]
    : left;
  return groups
    .slice(0, 3)
    .map((group) => group.replace(/^0+(?=.)/, ""))
    .join(":");
}

/** Transforma o histórico do usuário em features e pergunta ao modelo. */
export class ModelAnomalyScorer implements AnomalyScorer {
  constructor(
    private readonly prisma: PrismaService,
    private readonly model: OnnxAnomalyModel,
    private readonly now: () => number = Date.now,
  ) {}

  async score(
    context: RiskContext,
    signals: RiskSignals,
  ): Promise<number | null> {
    // Sem histórico não há hábito a comparar: só as regras decidem.
    if (!signals.hasHistory) {
      return null;
    }
    const recent = await this.prisma.loginEvent.findMany({
      where: { userId: context.userId, outcome: "SUCCEEDED" },
      orderBy: { createdAt: "desc" },
      take: HABIT_WINDOW,
      select: { createdAt: true, ipAddress: true },
    });
    const last = recent[0];
    if (last === undefined) {
      return null;
    }
    const now = this.now();
    const networks = new Set(
      recent
        .filter((event) => event.createdAt.getTime() > now - 24 * HOUR_MS)
        .map((event) => networkOf(event.ipAddress)),
    );
    return this.model.anomaly(
      buildFeatures({
        attemptHour: utcHour(new Date(now)),
        typicalHour: typicalHourOf(recent.map((e) => utcHour(e.createdAt))),
        newDevice: !signals.knownDevice,
        newNetwork: !signals.knownNetwork,
        recentFailures: signals.recentFailures,
        defenseMode: signals.defenseMode,
        hoursSinceLastSuccess: (now - last.createdAt.getTime()) / HOUR_MS,
        networksLast24h: networks.size,
      }),
    );
  }
}

/**
 * Carrega o modelo na subida e o entrega ao motor de risco. Se o modelo não
 * carregar (arquivo ausente, SHA-256 diferente), a API sobe só com as regras
 * e registra o motivo: as regras continuam valendo por conta própria.
 */
@Injectable()
export class AnomalyModelLoader implements OnModuleInit {
  private readonly log = new Logger(AnomalyModelLoader.name);

  constructor(
    private readonly risk: RiskService,
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.config.ANOMALY_MODEL === "off") {
      return;
    }
    try {
      const model = await OnnxAnomalyModel.load();
      this.risk.useAnomalyScorer(new ModelAnomalyScorer(this.prisma, model));
    } catch (error) {
      this.log.error(
        `Anomaly model unavailable, rules only: ${error instanceof Error ? error.message : "unknown error"}`,
      );
    }
  }
}
