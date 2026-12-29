import "reflect-metadata";
import { randomUUID } from "node:crypto";
import type { NestApplicationOptions } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { AppModule } from "./app.module.ts";
import type { AppConfig } from "./config/config.ts";

export async function createApp(
  config: AppConfig,
  nestOptions: NestApplicationOptions = {},
): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register(config),
    new FastifyAdapter({
      // X-Forwarded-For só vale vindo dos proxies configurados.
      trustProxy: config.TRUST_PROXY ?? false,
      // O ID de requisição é sempre gerado aqui: um ID vindo de fora poderia
      // forjar linhas de log ou injetar cabeçalhos.
      requestIdHeader: false,
      genReqId: () => randomUUID(),
    }),
    nestOptions,
  );

  app.useSecurityHeaders();
  app
    .getHttpAdapter()
    .getInstance()
    .addHook("onSend", async (request, reply) => {
      reply.header("x-request-id", request.id);
    });

  return app;
}
