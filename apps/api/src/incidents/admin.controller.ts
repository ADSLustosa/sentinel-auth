import {
  BadGatewayException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  type ClientRequest,
  type HeaderReply,
  requireSession,
} from "../auth/require-session.ts";
import { PrismaService } from "../database/prisma.service.ts";
import { MfaService } from "../mfa/mfa.service.ts";
import {
  SlidingWindowLimiter,
  type WindowRule,
} from "../rate-limit/sliding-window.ts";
import type { Session } from "../sessions/session-store.ts";
import { SessionStore } from "../sessions/session-store.ts";
import {
  type Analysis,
  AnalysisInvalidError,
  AnalystService,
  AnalystUnavailableError,
} from "./analyst.service.ts";

/** Análises por administrador: o LLM custa dinheiro e tempo. */
export const SUMMARIES_PER_ADMIN: WindowRule = {
  limit: 10,
  windowSeconds: 10 * 60,
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const eventSelect = {
  id: true,
  createdAt: true,
  ipAddress: true,
  userAgent: true,
  outcome: true,
  riskScore: true,
  riskDecision: true,
  riskReasons: true,
  user: { select: { email: true } },
} as const;

/**
 * API do painel de segurança. Só administradores, e só com segundo fator
 * ligado: uma senha vazada de administrador não basta para ver os dados.
 */
@Controller("admin")
export class AdminController {
  constructor(
    private readonly sessions: SessionStore,
    private readonly prisma: PrismaService,
    private readonly mfa: MfaService,
    private readonly analyst: AnalystService,
    private readonly limiter: SlidingWindowLimiter,
  ) {}

  @Get("incidents")
  async incidents(
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
    @Query("status") status?: string,
  ) {
    await this.requireAdmin(request, reply);
    const rows = await this.prisma.incident.findMany({
      where:
        status === "resolved" ? { status: "RESOLVED" } : { status: "OPEN" },
      orderBy: { lastSeen: "desc" },
      take: 100,
      include: { user: { select: { email: true } } },
    });
    return { incidents: rows.map((row) => this.present(row)) };
  }

  @Get("incidents/:id")
  async incident(
    @Param("id") id: string,
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ) {
    await this.requireAdmin(request, reply);
    const row = await this.findIncident(id);
    const events = await this.eventsOf(row);
    return {
      ...this.present(row),
      events: events.map((event) => this.presentEvent(event)),
    };
  }

  @Post("incidents/:id/summary")
  @HttpCode(200)
  async summarize(
    @Param("id") id: string,
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<Analysis> {
    const admin = await this.requireAdmin(request, reply);
    if (!this.analyst.enabled) {
      throw new ServiceUnavailableException({ error: "analyst_unavailable" });
    }
    const gate = await this.limiter.consume(
      `analyst:${admin.userId}`,
      SUMMARIES_PER_ADMIN,
    );
    if (!gate.allowed) {
      reply.header("retry-after", String(gate.retryAfterSeconds));
      throw new HttpException(
        { error: "too_many_attempts" },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const row = await this.findIncident(id);
    let analysis: Analysis;
    try {
      analysis = await this.analyst.analyze({
        kind: row.kind,
        severity: row.severity,
        userId: row.userId,
        firstSeen: row.firstSeen,
        lastSeen: row.lastSeen,
        events: await this.eventsOf(row),
      });
    } catch (error) {
      if (error instanceof AnalysisInvalidError) {
        throw new BadGatewayException({ error: "analysis_invalid" });
      }
      if (error instanceof AnalystUnavailableError) {
        throw new ServiceUnavailableException({ error: "analyst_unavailable" });
      }
      throw error;
    }
    await this.prisma.incident.update({
      where: { id: row.id },
      data: { summary: { ...analysis }, summarizedAt: new Date() },
    });
    return analysis;
  }

  @Post("incidents/:id/resolve")
  @HttpCode(204)
  async resolve(
    @Param("id") id: string,
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): Promise<void> {
    await this.requireAdmin(request, reply);
    const row = await this.findIncident(id);
    await this.prisma.incident.update({
      where: { id: row.id },
      data: { status: "RESOLVED", resolvedAt: new Date() },
    });
  }

  @Get("events")
  async events(
    @Req() request: ClientRequest,
    @Res({ passthrough: true }) reply: HeaderReply,
    @Query("limit") limit?: string,
  ) {
    await this.requireAdmin(request, reply);
    const take = Math.min(
      Math.max(Number.parseInt(limit ?? "50", 10) || 50, 1),
      200,
    );
    const rows = await this.prisma.loginEvent.findMany({
      orderBy: { createdAt: "desc" },
      take,
      select: eventSelect,
    });
    return { events: rows.map((row) => this.presentEvent(row)) };
  }

  private async requireAdmin(
    request: ClientRequest,
    reply: HeaderReply,
  ): Promise<Session> {
    const session = await requireSession(this.sessions, request, reply);
    const user = await this.prisma.user.findUnique({
      where: { id: session.userId },
      select: { role: true, _count: { select: { passkeys: true } } },
    });
    if (user?.role !== "ADMIN") {
      throw new ForbiddenException({ error: "forbidden" });
    }
    const hasSecondFactor =
      user._count.passkeys > 0 || (await this.mfa.isEnabled(session.userId));
    if (!hasSecondFactor) {
      throw new ForbiddenException({ error: "admin_mfa_required" });
    }
    // Respostas do painel nunca ficam em cache.
    reply.header("cache-control", "no-store");
    return session;
  }

  private async findIncident(id: string) {
    const row = UUID.test(id)
      ? await this.prisma.incident.findUnique({
          where: { id },
          include: { user: { select: { email: true } } },
        })
      : null;
    if (row === null) {
      throw new NotFoundException({ error: "incident_not_found" });
    }
    return row;
  }

  private async eventsOf(row: {
    userId: string | null;
    firstSeen: Date;
    lastSeen: Date;
  }) {
    if (row.userId === null) {
      return [];
    }
    // O contexto do incidente: a última hora antes dele até o fim.
    return this.prisma.loginEvent.findMany({
      where: {
        userId: row.userId,
        createdAt: {
          gte: new Date(row.firstSeen.getTime() - 3_600_000),
          lte: new Date(row.lastSeen.getTime() + 1_000),
        },
      },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: eventSelect,
    });
  }

  private present(row: {
    id: string;
    kind: string;
    severity: string;
    status: string;
    eventCount: number;
    firstSeen: Date;
    lastSeen: Date;
    summary: unknown;
    user: { email: string } | null;
  }) {
    return {
      id: row.id,
      kind: row.kind,
      severity: row.severity,
      status: row.status,
      userEmail: row.user?.email ?? null,
      eventCount: row.eventCount,
      firstSeen: row.firstSeen.toISOString(),
      lastSeen: row.lastSeen.toISOString(),
      summary: row.summary ?? null,
    };
  }

  private presentEvent(row: {
    id: string;
    createdAt: Date;
    ipAddress: string;
    userAgent: string | null;
    outcome: string;
    riskScore: number | null;
    riskDecision: string | null;
    riskReasons: string[];
    user: { email: string } | null;
  }) {
    return {
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      ipAddress: row.ipAddress,
      userAgent: row.userAgent,
      outcome: row.outcome,
      riskScore: row.riskScore,
      riskDecision: row.riskDecision,
      riskReasons: row.riskReasons,
      userEmail: row.user?.email ?? null,
    };
  }
}
