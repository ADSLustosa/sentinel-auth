import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import { PrismaService } from "../database/prisma.service.ts";

@Controller("health")
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  /** Liveness: o processo está vivo. Não consulta nada externo. */
  @Get()
  check(): { status: "ok" } {
    return { status: "ok" };
  }

  /** Readiness: a API consegue atender, porque o banco responde. */
  @Get("ready")
  async ready(): Promise<{ status: "ok" }> {
    if (await this.prisma.isReachable()) {
      return { status: "ok" };
    }
    throw new ServiceUnavailableException({ status: "unavailable" });
  }
}
