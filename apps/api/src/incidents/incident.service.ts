import { Injectable } from "@nestjs/common";
import { PrismaService } from "../database/prisma.service.ts";

export type IncidentKind = "RISK_BLOCK" | "RISK_STEP_UP" | "MFA_FAILURES";

const SEVERITY = {
  RISK_BLOCK: "HIGH",
  RISK_STEP_UP: "MEDIUM",
  MFA_FAILURES: "LOW",
} as const;

/** Eventos do mesmo tipo e da mesma conta dentro desta janela viram um incidente só. */
const GROUP_WINDOW_MS = 24 * 3_600_000;

/** Agrupa eventos suspeitos em incidentes para o painel de segurança. */
@Injectable()
export class IncidentService {
  constructor(private readonly prisma: PrismaService) {}

  async record(userId: string, kind: IncidentKind): Promise<void> {
    const open = await this.prisma.incident.findFirst({
      where: {
        userId,
        kind,
        status: "OPEN",
        lastSeen: { gte: new Date(Date.now() - GROUP_WINDOW_MS) },
      },
      select: { id: true },
    });
    if (open !== null) {
      await this.prisma.incident.update({
        where: { id: open.id },
        data: { eventCount: { increment: 1 }, lastSeen: new Date() },
      });
      return;
    }
    await this.prisma.incident.create({
      data: { userId, kind, severity: SEVERITY[kind] },
    });
  }
}
