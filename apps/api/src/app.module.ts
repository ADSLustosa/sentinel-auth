import { type DynamicModule, Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { AuthController } from "./auth/auth.controller.ts";
import { createBreachChecker } from "./auth/breached-password.ts";
import { OriginGuard } from "./auth/origin.guard.ts";
import { ReauthService } from "./auth/reauth.service.ts";
import { SignInService } from "./auth/sign-in.service.ts";
import { BREACH_CHECKER, SignUpService } from "./auth/sign-up.service.ts";
import { APP_CONFIG, type AppConfig } from "./config/config.ts";
import { PrismaService } from "./database/prisma.service.ts";
import { HealthController } from "./health/health.controller.ts";
import { AdminController } from "./incidents/admin.controller.ts";
import { AnalystService } from "./incidents/analyst.service.ts";
import { IncidentService } from "./incidents/incident.service.ts";
import { MfaController } from "./mfa/mfa.controller.ts";
import { MfaService } from "./mfa/mfa.service.ts";
import { MfaChallengeStore } from "./mfa/mfa-challenge-store.ts";
import { MetricsController } from "./observability/metrics.controller.ts";
import { MetricsService } from "./observability/metrics.service.ts";
import { PasskeyController } from "./passkeys/passkey.controller.ts";
import { PasskeyService } from "./passkeys/passkey.service.ts";
import { SlidingWindowLimiter } from "./rate-limit/sliding-window.ts";
import { AnomalyModelLoader } from "./risk/model-anomaly-scorer.ts";
import { RiskService } from "./risk/risk.service.ts";
import { SessionStore } from "./sessions/session-store.ts";
import { ValkeyService } from "./sessions/valkey.service.ts";

@Module({})
export class AppModule {
  /** Monta o módulo com a configuração já validada por quem chama. */
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [
        HealthController,
        AuthController,
        MfaController,
        PasskeyController,
        AdminController,
        MetricsController,
      ],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        PrismaService,
        ValkeyService,
        {
          provide: BREACH_CHECKER,
          useValue: createBreachChecker({
            baseUrl: config.PWNED_PASSWORDS_URL,
          }),
        },
        SignUpService,
        // SessionStore não conhece o Nest: a fábrica entrega o cliente Valkey.
        {
          provide: SessionStore,
          useFactory: (valkey: ValkeyService) => new SessionStore(valkey),
          inject: [ValkeyService],
        },
        {
          provide: SlidingWindowLimiter,
          useFactory: (valkey: ValkeyService) =>
            new SlidingWindowLimiter(valkey),
          inject: [ValkeyService],
        },
        {
          provide: MfaChallengeStore,
          useFactory: (valkey: ValkeyService) => new MfaChallengeStore(valkey),
          inject: [ValkeyService],
        },
        SignInService,
        ReauthService,
        MfaService,
        PasskeyService,
        RiskService,
        AnomalyModelLoader,
        IncidentService,
        AnalystService,
        MetricsService,
        // Guard global: vale para toda rota, inclusive as que ainda virão.
        { provide: APP_GUARD, useClass: OriginGuard },
      ],
    };
  }
}
