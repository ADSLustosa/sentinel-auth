import { type DynamicModule, Module } from "@nestjs/common";
import { APP_CONFIG, type AppConfig } from "./config/config.ts";
import { PrismaService } from "./database/prisma.service.ts";
import { HealthController } from "./health/health.controller.ts";

@Module({})
export class AppModule {
  /** Monta o módulo com a configuração já validada por quem chama. */
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController],
      providers: [{ provide: APP_CONFIG, useValue: config }, PrismaService],
    };
  }
}
