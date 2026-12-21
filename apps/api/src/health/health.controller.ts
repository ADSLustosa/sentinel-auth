import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import { PrismaService } from "../database/prisma.service.ts";
import { ValkeyService } from "../sessions/valkey.service.ts";

@Controller("health")
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly valkey: ValkeyService,
  ) {}

  /** Liveness: o processo está vivo. Não consulta nada externo. */
  @Get()
  check(): { status: "ok" } {
    return { status: "ok" };
  }

  /** Readiness: a API consegue atender, porque o banco e o Valkey respondem. */
  @Get("ready")
  async ready(): Promise<{ status: "ok" }> {
    // Em paralelo: a resposta leva o tempo da checagem mais lenta, não a soma.
    const [database, sessions] = await Promise.all([
      this.prisma.isReachable(),
      this.valkey.isReachable(),
    ]);
    if (database && sessions) {
      return { status: "ok" };
    }
    throw new ServiceUnavailableException({ status: "unavailable" });
  }
}
