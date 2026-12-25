/**
 * Camada 1 do motor de risco: regras determinísticas, explicáveis e testáveis.
 * Cada sinal soma pontos com um motivo legível; o total (0 a 100) decide.
 */

export interface RiskSignals {
  /** O usuário já entrou com sucesso alguma vez. */
  readonly hasHistory: boolean;
  /** O cookie de aparelho é de um aparelho já usado por este usuário. */
  readonly knownDevice: boolean;
  /** Já houve login com sucesso desta rede (/24 no IPv4, /48 no IPv6). */
  readonly knownNetwork: boolean;
  /** Senhas ou códigos errados desta conta nos últimos 15 minutos. */
  readonly recentFailures: number;
  /** O serviço inteiro está sob pico de falhas (credential stuffing). */
  readonly defenseMode: boolean;
  /** Nota do modelo de anomalia (0 a 1), ou null se ele não estiver ativo. */
  readonly anomaly: number | null;
}

export type RiskReason =
  | "first_sign_in"
  | "new_device"
  | "new_network"
  | "recent_failures"
  | "credential_stuffing_wave"
  | "anomalous_pattern";

export interface RiskScore {
  readonly score: number;
  readonly reasons: RiskReason[];
}

export type RiskDecision = "ALLOW" | "STEP_UP" | "BLOCK";

/** Pede um segundo fator a partir daqui. */
export const STEP_UP_AT = 30;
/** Bloqueia a partir daqui. */
export const BLOCK_AT = 70;

const WEIGHTS = {
  first_sign_in: 10,
  new_device: 25,
  new_network: 20,
  recent_failures: 25,
  credential_stuffing_wave: 20,
} as const;

/** Até quantos pontos o modelo de anomalia pode somar. */
const ANOMALY_MAX_POINTS = 30;
/** A partir de que nota o modelo vira um motivo explícito. */
const ANOMALY_REASON_AT = 0.5;
const FAILURES_THRESHOLD = 3;

export function scoreRules(signals: RiskSignals): RiskScore {
  const reasons: RiskReason[] = [];
  let score = 0;
  const add = (reason: keyof typeof WEIGHTS) => {
    reasons.push(reason);
    score += WEIGHTS[reason];
  };

  if (!signals.hasHistory) {
    // Sem histórico, todo aparelho e toda rede são novos: um peso só, leve.
    add("first_sign_in");
  } else {
    if (!signals.knownDevice) add("new_device");
    if (!signals.knownNetwork) add("new_network");
  }
  if (signals.recentFailures >= FAILURES_THRESHOLD) add("recent_failures");
  if (signals.defenseMode) add("credential_stuffing_wave");
  if (signals.anomaly !== null) {
    const anomaly = Math.min(Math.max(signals.anomaly, 0), 1);
    score += Math.round(anomaly * ANOMALY_MAX_POINTS);
    if (anomaly >= ANOMALY_REASON_AT) reasons.push("anomalous_pattern");
  }
  return { score: Math.min(score, 100), reasons };
}

export function decide(score: number): RiskDecision {
  if (score >= BLOCK_AT) return "BLOCK";
  if (score >= STEP_UP_AT) return "STEP_UP";
  return "ALLOW";
}
