/**
 * Features do modelo de anomalia. A ordem e as fórmulas são um contrato com
 * ml/train.py (lista "features" em models/anomaly-v1.json): mudar uma delas
 * exige treinar e versionar um modelo novo.
 */
export interface AnomalyFacts {
  /** Hora da tentativa em UTC, com fração (14.5 = 14h30). */
  readonly attemptHour: number;
  /** Hora habitual dos logins do usuário em UTC, ou null sem histórico. */
  readonly typicalHour: number | null;
  readonly newDevice: boolean;
  readonly newNetwork: boolean;
  readonly recentFailures: number;
  readonly defenseMode: boolean;
  /** Horas desde o último login com sucesso, ou null se nunca houve. */
  readonly hoursSinceLastSuccess: number | null;
  /** Redes distintas com login de sucesso nas últimas 24 horas. */
  readonly networksLast24h: number;
}

export const FEATURE_COUNT = 7;
const IDLE_CAP_HOURS = 24 * 90;

const clamp01 = (value: number): number => Math.min(Math.max(value, 0), 1);
const flag = (value: boolean): number => (value ? 1 : 0);

/** Distância entre duas horas no relógio de 24 h (no máximo 12). */
const hourDistance = (a: number, b: number): number => {
  const diff = Math.abs(a - b) % 24;
  return Math.min(diff, 24 - diff);
};

export function buildFeatures(facts: AnomalyFacts): number[] {
  return [
    facts.typicalHour === null
      ? 0.5
      : clamp01(hourDistance(facts.attemptHour, facts.typicalHour) / 12),
    flag(facts.newDevice),
    flag(facts.newNetwork),
    clamp01(Math.min(facts.recentFailures, 10) / 10),
    flag(facts.defenseMode),
    facts.hoursSinceLastSuccess === null
      ? 1
      : clamp01(
          Math.log1p(Math.max(facts.hoursSinceLastSuccess, 0)) /
            Math.log1p(IDLE_CAP_HOURS),
        ),
    clamp01(Math.min(facts.networksLast24h, 10) / 10),
  ];
}

/** Média circular das horas (23h e 1h dão meia-noite, não meio-dia). */
export function typicalHourOf(hours: readonly number[]): number | null {
  if (hours.length === 0) {
    return null;
  }
  let x = 0;
  let y = 0;
  for (const hour of hours) {
    const angle = (hour / 24) * 2 * Math.PI;
    x += Math.cos(angle);
    y += Math.sin(angle);
  }
  const angle = Math.atan2(y, x);
  return ((((angle / (2 * Math.PI)) * 24) % 24) + 24) % 24;
}
