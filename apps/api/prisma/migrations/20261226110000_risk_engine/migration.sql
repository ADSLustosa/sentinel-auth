-- Etapa 8: motor de risco v1. Cada login com senha certa guarda a nota, os
-- motivos e a decisão; aparelhos conhecidos ficam por usuário.

CREATE TYPE "risk_decision" AS ENUM ('ALLOW', 'STEP_UP', 'BLOCK');

ALTER TYPE "login_outcome" ADD VALUE 'BLOCKED';

ALTER TABLE "login_events"
    ADD COLUMN "risk_score" SMALLINT,
    ADD COLUMN "risk_reasons" TEXT[] DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN "risk_decision" "risk_decision",
    ADD CONSTRAINT "login_events_risk_score_check" CHECK ("risk_score" BETWEEN 0 AND 100);

CREATE TABLE "known_devices" (
    "user_id" UUID NOT NULL,
    "device_hash" CHAR(43) NOT NULL,
    "first_seen" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "known_devices_pkey" PRIMARY KEY ("user_id", "device_hash")
);

ALTER TABLE "known_devices" ADD CONSTRAINT "known_devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- O motor consulta o histórico do usuário por resultado e data.
CREATE INDEX "login_events_user_id_outcome_created_at_idx" ON "login_events"("user_id", "outcome", "created_at");
