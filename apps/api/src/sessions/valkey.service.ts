import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
} from "@nestjs/common";
import { Valkey } from "iovalkey";
import { APP_CONFIG, type AppConfig } from "../config/config.ts";

@Injectable()
export class ValkeyService extends Valkey implements OnModuleDestroy {
  private readonly log = new Logger(ValkeyService.name);
  private reportedDown = false;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    super(config.VALKEY_URL, {
      // Conecta no primeiro comando, não na subida: a API sobe mesmo sem Valkey
      // e o /health/ready conta a verdade.
      lazyConnect: true,
      // Um Valkey travado não pendura requisições: 2 s para conectar e uma
      // única nova tentativa por comando.
      connectTimeout: 2_000,
      maxRetriesPerRequest: 1,
    });
    // Sem um ouvinte, cada erro de conexão vira uma linha no console. Aqui, uma
    // linha por queda e sem a mensagem do driver (ela traz host e porta).
    this.on("error", () => {
      if (!this.reportedDown) {
        this.reportedDown = true;
        this.log.warn("Valkey connection error");
      }
    });
    this.on("ready", () => {
      this.reportedDown = false;
    });
  }

  /** Responde se o Valkey atende agora. Nunca lança erro. */
  async isReachable(): Promise<boolean> {
    try {
      return (await this.ping()) === "PONG";
    } catch {
      this.log.warn("Valkey readiness check failed");
      return false;
    }
  }

  onModuleDestroy(): void {
    // disconnect() também interrompe as tentativas de reconexão.
    this.disconnect();
  }
}
