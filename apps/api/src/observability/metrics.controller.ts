import { createHash, timingSafeEqual } from "node:crypto";
import {
  Controller,
  Get,
  Headers,
  Inject,
  NotFoundException,
  Res,
  UnauthorizedException,
} from "@nestjs/common";
import type { HeaderReply } from "../auth/require-session.ts";
import { APP_CONFIG, type AppConfig } from "../config/config.ts";
import { MetricsService } from "./metrics.service.ts";

const digest = (value: string): Buffer =>
  createHash("sha256").update(value).digest();

/**
 * /metrics só existe com METRICS_TOKEN definido e só responde com o token no
 * cabeçalho Authorization. Comparação em tempo constante, sobre os SHA-256
 * (tamanhos iguais, e o tamanho do token não vaza).
 */
@Controller("metrics")
export class MetricsController {
  constructor(
    private readonly metrics: MetricsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get()
  scrape(
    @Headers("authorization") authorization: string | undefined,
    @Res({ passthrough: true }) reply: HeaderReply,
  ): string {
    const token = this.config.METRICS_TOKEN;
    if (token === undefined) {
      throw new NotFoundException();
    }
    const given = authorization?.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length)
      : "";
    if (!timingSafeEqual(digest(given), digest(token))) {
      throw new UnauthorizedException({ error: "unauthenticated" });
    }
    reply.header("content-type", "text/plain; version=0.0.4; charset=utf-8");
    reply.header("cache-control", "no-store");
    return this.metrics.render();
  }
}
