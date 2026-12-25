import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { InferenceSession, Tensor } from "onnxruntime-node";
import { z } from "zod";
import { FEATURE_COUNT } from "./anomaly-features.ts";

// Os arquivos ficam em apps/api/models; este módulo está em src/risk (ou em
// dist/risk depois do build): dois níveis acima, nos dois casos.
export const MODEL_FILE = fileURLToPath(
  new URL("../../models/anomaly-v1.onnx", import.meta.url),
);
export const MODEL_CONTRACT = fileURLToPath(
  new URL("../../models/anomaly-v1.json", import.meta.url),
);

const contractSchema = z.object({
  name: z.string(),
  features: z.array(z.string()).length(FEATURE_COUNT),
  output: z.string(),
  calibration: z.object({
    type: z.literal("platt"),
    a: z.number(),
    b: z.number(),
  }),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

/**
 * Camada 2 do motor de risco: o Isolation Forest treinado em ml/train.py,
 * executado no próprio processo com o ONNX Runtime (sem serviço externo).
 * O arquivo do modelo só é aceito se o SHA-256 bater com o contrato.
 */
export class OnnxAnomalyModel {
  private constructor(
    private readonly session: InferenceSession,
    private readonly output: string,
    private readonly a: number,
    private readonly b: number,
  ) {}

  static async load(
    modelFile: string = MODEL_FILE,
    contractFile: string = MODEL_CONTRACT,
  ): Promise<OnnxAnomalyModel> {
    const contract = contractSchema.parse(
      JSON.parse(await readFile(contractFile, "utf8")),
    );
    const bytes = await readFile(modelFile);
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (digest !== contract.sha256) {
      throw new Error("Anomaly model SHA-256 does not match its contract");
    }
    const session = await InferenceSession.create(bytes, {
      // Um thread basta para uma linha; não disputa CPU com o Argon2id.
      intraOpNumThreads: 1,
      interOpNumThreads: 1,
    });
    return new OnnxAnomalyModel(
      session,
      contract.output,
      contract.calibration.a,
      contract.calibration.b,
    );
  }

  /** Nota de anomalia (0 a 1) para um vetor de features do contrato. */
  async anomaly(features: readonly number[]): Promise<number> {
    if (features.length !== FEATURE_COUNT) {
      throw new Error(`Expected ${FEATURE_COUNT} features`);
    }
    if (features.some((v) => !Number.isFinite(v) || v < 0 || v > 1)) {
      throw new Error("Features must be between 0 and 1");
    }
    const input = new Tensor("float32", Float32Array.from(features), [
      1,
      FEATURE_COUNT,
    ]);
    const results = await this.session.run(
      { [this.session.inputNames[0] ?? "X"]: input },
      [this.output],
    );
    const score = Number(results[this.output]?.data[0]);
    return 1 / (1 + Math.exp(-(this.a * score + this.b)));
  }
}
