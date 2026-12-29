import { describe, expect, it } from "vitest";
import {
  BLOCK_AT,
  decide,
  type RiskSignals,
  STEP_UP_AT,
  scoreRules,
} from "../src/risk/rules.ts";

const calm: RiskSignals = {
  hasHistory: true,
  knownDevice: true,
  knownNetwork: true,
  recentFailures: 0,
  defenseMode: false,
  anomaly: null,
};

describe("risk rules", () => {
  it("scores a known device on a known network as zero", () => {
    expect(scoreRules(calm)).toEqual({ score: 0, reasons: [] });
  });

  it("adds a weighted reason for each signal", () => {
    expect(scoreRules({ ...calm, knownDevice: false }).reasons).toEqual([
      "new_device",
    ]);
    expect(
      scoreRules({ ...calm, knownDevice: false, knownNetwork: false }),
    ).toEqual({ score: 45, reasons: ["new_device", "new_network"] });
  });

  it("does not punish the first sign-in for having no history", () => {
    const first = scoreRules({
      ...calm,
      hasHistory: false,
      knownDevice: false,
      knownNetwork: false,
    });
    expect(first).toEqual({ score: 10, reasons: ["first_sign_in"] });
  });

  it("weighs recent failures and a credential stuffing wave", () => {
    expect(scoreRules({ ...calm, recentFailures: 2 }).score).toBe(0);
    expect(scoreRules({ ...calm, recentFailures: 3 })).toEqual({
      score: 25,
      reasons: ["recent_failures"],
    });
    expect(scoreRules({ ...calm, defenseMode: true })).toEqual({
      score: 20,
      reasons: ["credential_stuffing_wave"],
    });
  });

  it("adds the anomaly model's opinion, up to 30 points", () => {
    expect(scoreRules({ ...calm, anomaly: 0.5 })).toEqual({
      score: 15,
      reasons: ["anomalous_pattern"],
    });
    expect(scoreRules({ ...calm, anomaly: 0.1 })).toEqual({
      score: 3,
      reasons: [],
    });
  });

  it("caps the score at 100", () => {
    const worst = scoreRules({
      hasHistory: true,
      knownDevice: false,
      knownNetwork: false,
      recentFailures: 10,
      defenseMode: true,
      anomaly: 1,
    });
    expect(worst.score).toBe(100);
  });

  it("maps scores to decisions at the documented thresholds", () => {
    expect([STEP_UP_AT, BLOCK_AT]).toEqual([30, 70]);
    expect(decide(29)).toBe("ALLOW");
    expect(decide(30)).toBe("STEP_UP");
    expect(decide(69)).toBe("STEP_UP");
    expect(decide(70)).toBe("BLOCK");
  });
});
