import { readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildFeatures } from "../src/risk/anomaly-features.ts";
import {
  MODEL_CONTRACT,
  MODEL_FILE,
  OnnxAnomalyModel,
} from "../src/risk/onnx-anomaly-model.ts";

interface Contract {
  readonly reference: ReadonlyArray<{
    readonly features: number[];
    readonly anomaly: number;
  }>;
}

const calm = {
  attemptHour: 14,
  typicalHour: 14,
  newDevice: false,
  newNetwork: false,
  recentFailures: 0,
  defenseMode: false,
  hoursSinceLastSuccess: 20,
  networksLast24h: 1,
};

describe("anomaly features", () => {
  it("keeps every feature between 0 and 1, in the contract order", () => {
    const features = buildFeatures({
      ...calm,
      attemptHour: 2,
      typicalHour: 14,
      newDevice: true,
      newNetwork: true,
      recentFailures: 40,
      defenseMode: true,
      hoursSinceLastSuccess: 100_000,
      networksLast24h: 30,
    });
    expect(features).toEqual([1, 1, 1, 1, 1, 1, 1]);
  });

  it("measures the hour deviation around the clock", () => {
    const [late] = buildFeatures({ ...calm, attemptHour: 23, typicalHour: 1 });
    expect(late).toBeCloseTo(2 / 12, 6);
  });

  it("treats a missing history as fully idle and the hour as neutral", () => {
    const features = buildFeatures({
      ...calm,
      typicalHour: null,
      hoursSinceLastSuccess: null,
    });
    expect(features[0]).toBe(0.5);
    expect(features[5]).toBe(1);
  });
});

describe("ONNX anomaly model", () => {
  it("reproduces the scores computed in Python when the model was trained", async () => {
    const model = await OnnxAnomalyModel.load();
    const contract = JSON.parse(
      await readFile(MODEL_CONTRACT, "utf8"),
    ) as Contract;

    for (const { features, anomaly } of contract.reference) {
      expect(await model.anomaly(features)).toBeCloseTo(anomaly, 3);
    }
  });

  it("scores an attack-like attempt high and a habitual one low", async () => {
    const model = await OnnxAnomalyModel.load();
    const habitual = await model.anomaly(buildFeatures(calm));
    const attack = await model.anomaly(
      buildFeatures({
        ...calm,
        attemptHour: 3,
        newDevice: true,
        newNetwork: true,
        recentFailures: 2,
        hoursSinceLastSuccess: 900,
        networksLast24h: 4,
      }),
    );
    expect(habitual).toBeLessThan(0.2);
    expect(attack).toBeGreaterThan(0.5);
  });

  it("refuses a model file whose SHA-256 does not match the contract", async () => {
    const bytes = await readFile(MODEL_FILE);
    bytes[bytes.length - 1] = (bytes.at(-1) ?? 0) ^ 0xff;
    const tampered = join(tmpdir(), `tampered-${process.pid}.onnx`);
    await writeFile(tampered, bytes);

    await expect(OnnxAnomalyModel.load(tampered)).rejects.toThrow(/SHA-256/);
  });

  it("refuses a feature vector of the wrong size or out of range", async () => {
    const model = await OnnxAnomalyModel.load();
    await expect(model.anomaly([0, 0, 0])).rejects.toThrow(/7 features/);
    await expect(model.anomaly([0, 0, 0, 0, 0, 0, 2])).rejects.toThrow(
      /between 0 and 1/,
    );
  });
});
