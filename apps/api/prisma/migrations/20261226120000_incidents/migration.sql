-- Etapa 10: papéis, incidentes e a análise do LLM.

CREATE TYPE "user_role" AS ENUM ('USER', 'ADMIN');
CREATE TYPE "incident_kind" AS ENUM ('RISK_BLOCK', 'RISK_STEP_UP', 'MFA_FAILURES');
CREATE TYPE "incident_severity" AS ENUM ('LOW', 'MEDIUM', 'HIGH');
CREATE TYPE "incident_status" AS ENUM ('OPEN', 'RESOLVED');

ALTER TABLE "users" ADD COLUMN "role" "user_role" NOT NULL DEFAULT 'USER';

CREATE TABLE "incidents" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "user_id" UUID,
    "kind" "incident_kind" NOT NULL,
    "severity" "incident_severity" NOT NULL,
    "status" "incident_status" NOT NULL DEFAULT 'OPEN',
    "event_count" INTEGER NOT NULL DEFAULT 1,
    "first_seen" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "summary" JSONB,
    "summarized_at" TIMESTAMPTZ(3),
    "resolved_at" TIMESTAMPTZ(3),

    CONSTRAINT "incidents_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "incidents_event_count_check" CHECK ("event_count" >= 1)
);

CREATE INDEX "incidents_status_last_seen_idx" ON "incidents"("status", "last_seen");
CREATE INDEX "incidents_user_id_kind_status_idx" ON "incidents"("user_id", "kind", "status");

ALTER TABLE "incidents" ADD CONSTRAINT "incidents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
