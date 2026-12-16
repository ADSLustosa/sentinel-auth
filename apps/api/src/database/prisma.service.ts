import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
} from "@nestjs/common";
import { PrismaPg } from "@prisma/adapter-pg";
import { APP_CONFIG, type AppConfig } from "../config/config.ts";
import { PrismaClient } from "../generated/prisma/client.ts";

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    super({
      adapter: new PrismaPg({
        connectionString: config.DATABASE_URL,
        // O driver pg não tem limite de tempo por padrão: sem isto, um banco
        // travado deixaria o /health/ready pendurado para sempre.
        connectionTimeoutMillis: 2_000,
      }),
    });
  }

  /** Responde se o banco aceita uma consulta agora. Nunca lança erro. */
  async isReachable(): Promise<boolean> {
    try {
      await this.$queryRaw`SELECT 1`;
      return true;
    } catch {
      // Sem a mensagem do driver: ela traz host, porta e usuário do banco.
      this.logger.warn("Database readiness check failed");
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
