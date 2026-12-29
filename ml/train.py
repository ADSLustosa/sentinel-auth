"""Treina o modelo de anomalia do sentinel-auth e exporta para ONNX.

Isolation Forest treinado só com logins legítimos sintéticos (aprendizado não
supervisionado): o modelo aprende como é um login normal, e o que foge disso
ganha nota alta. Ataques sintéticos entram só na avaliação e na calibração.

Saídas (reprodutíveis: mesma semente, mesmas versões, mesmos bytes):
  apps/api/models/anomaly-v1.onnx   modelo
  apps/api/models/anomaly-v1.json   contrato: features, calibração, SHA-256,
                                    métricas e vetores de referência
  ml/REPORT.md                      relatório de avaliação

Uso: .venv/bin/python train.py
"""

from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path

import numpy as np
from skl2onnx import to_onnx
from sklearn.ensemble import IsolationForest
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    average_precision_score,
    precision_score,
    recall_score,
    roc_auc_score,
)

SEED = 20261226
ROOT = Path(__file__).resolve().parent.parent
MODELS = ROOT / "apps" / "api" / "models"

# Ordem e significado das features: o mesmo contrato de
# apps/api/src/risk/anomaly-features.ts. Todas ficam entre 0 e 1.
FEATURES = [
    "hour_deviation",  # distância circular até a hora habitual, / 12
    "new_device",  # 0 ou 1
    "new_network",  # 0 ou 1
    "recent_failures",  # falhas em 15 min, até 10, / 10
    "defense_mode",  # 0 ou 1
    "idle_time",  # log1p(horas desde o último sucesso) / log1p(2160)
    "network_spread",  # redes distintas com sucesso em 24 h, até 10, / 10
]

IDLE_CAP_HOURS = 24 * 90


def idle(hours: np.ndarray) -> np.ndarray:
    return np.minimum(np.log1p(hours) / math.log1p(IDLE_CAP_HOURS), 1.0)


def legit(rng: np.random.Generator, n: int) -> np.ndarray:
    """Logins legítimos: hora habitual, aparelho e rede quase sempre conhecidos."""
    deviation = np.minimum(np.abs(rng.normal(0, 1.5, n)), 12) / 12
    # Viajantes: rede nova, aparelho conhecido, hora deslocada.
    travelling = rng.random(n) < 0.08
    deviation = np.where(travelling, rng.uniform(0.1, 0.5, n), deviation)
    return np.column_stack(
        [
            deviation,
            (rng.random(n) < 0.05).astype(float),
            np.where(travelling, 1.0, (rng.random(n) < 0.10).astype(float)),
            np.minimum(rng.poisson(0.2, n), 10) / 10,
            (rng.random(n) < 0.01).astype(float),
            idle(rng.lognormal(math.log(20), 1.0, n)),
            np.minimum(1 + rng.poisson(0.2, n), 10) / 10,
        ]
    )


def stuffing(rng: np.random.Generator, n: int) -> np.ndarray:
    """Credential stuffing: senha vazada testada de outro lugar, em massa."""
    return np.column_stack(
        [
            rng.uniform(0, 1, n),
            (rng.random(n) < 0.95).astype(float),
            (rng.random(n) < 0.95).astype(float),
            np.minimum(rng.poisson(2.0, n), 10) / 10,
            (rng.random(n) < 0.7).astype(float),
            idle(rng.lognormal(math.log(300), 1.0, n)),
            np.minimum(1 + rng.poisson(1.5, n), 10) / 10,
        ]
    )


def takeover(rng: np.random.Generator, n: int) -> np.ndarray:
    """Invasão dirigida: poucos erros, aparelho e rede novos, hora estranha."""
    return np.column_stack(
        [
            rng.uniform(0.25, 1, n),
            (rng.random(n) < 0.9).astype(float),
            (rng.random(n) < 0.85).astype(float),
            np.minimum(rng.poisson(1.0, n), 10) / 10,
            (rng.random(n) < 0.05).astype(float),
            idle(rng.lognormal(math.log(100), 1.0, n)),
            np.minimum(1 + rng.poisson(0.8, n), 10) / 10,
        ]
    )


def main() -> None:
    rng = np.random.default_rng(SEED)
    train = legit(rng, 20_000)
    calib_x = np.vstack([legit(rng, 4_000), stuffing(rng, 400), takeover(rng, 400)])
    calib_y = np.r_[np.zeros(4_000), np.ones(800)]
    test_x = np.vstack([legit(rng, 5_000), stuffing(rng, 500), takeover(rng, 500)])
    test_y = np.r_[np.zeros(5_000), np.ones(1_000)]

    forest = IsolationForest(
        n_estimators=75, max_samples=128, random_state=SEED
    ).fit(train.astype(np.float32))

    # Calibração de Platt: transforma o decision_function (menor = mais
    # estranho) numa nota de 0 a 1.
    calib_scores = forest.decision_function(calib_x.astype(np.float32))
    platt = LogisticRegression().fit(calib_scores.reshape(-1, 1), calib_y)
    a, b = float(platt.coef_[0][0]), float(platt.intercept_[0])

    def anomaly(x: np.ndarray) -> np.ndarray:
        s = forest.decision_function(x.astype(np.float32))
        return 1 / (1 + np.exp(-(a * s + b)))

    test_anomaly = anomaly(test_x)
    flagged = test_anomaly >= 0.5
    metrics = {
        "roc_auc": round(float(roc_auc_score(test_y, test_anomaly)), 4),
        "pr_auc": round(float(average_precision_score(test_y, test_anomaly)), 4),
        "precision_at_0_5": round(float(precision_score(test_y, flagged)), 4),
        "recall_at_0_5": round(float(recall_score(test_y, flagged)), 4),
        "false_positive_rate_at_0_5": round(
            float(flagged[test_y == 0].mean()), 4
        ),
        "test_size": {"legit": 5_000, "attack": 1_000},
    }

    onnx_model = to_onnx(
        forest,
        train[:1].astype(np.float32),
        target_opset={"": 18, "ai.onnx.ml": 3},
    )
    onnx_bytes = onnx_model.SerializeToString()
    MODELS.mkdir(parents=True, exist_ok=True)
    (MODELS / "anomaly-v1.onnx").write_bytes(onnx_bytes)

    reference = np.vstack([legit(rng, 3), stuffing(rng, 3)])
    contract = {
        "name": "anomaly-v1",
        "algorithm": "IsolationForest(n_estimators=75, max_samples=128)",
        "features": FEATURES,
        "output": "scores",
        "calibration": {"type": "platt", "a": a, "b": b},
        "sha256": hashlib.sha256(onnx_bytes).hexdigest(),
        "seed": SEED,
        "metrics": metrics,
        "reference": [
            {
                "features": [round(float(v), 6) for v in row],
                "anomaly": round(float(anomaly(row.reshape(1, -1).round(6))[0]), 4),
            }
            for row in reference
        ],
    }
    (MODELS / "anomaly-v1.json").write_text(json.dumps(contract, indent=2) + "\n")

    report = f"""# Relatório do modelo de anomalia (anomaly-v1)

Gerado por `ml/train.py` (semente {SEED}). Dados sintéticos; os números medem
o modelo contra os cenários simulados, não contra tráfego real.

| Métrica | Valor |
| --- | --- |
| ROC-AUC | {metrics['roc_auc']} |
| PR-AUC | {metrics['pr_auc']} |
| Precisão com nota ≥ 0,5 | {metrics['precision_at_0_5']} |
| Recall com nota ≥ 0,5 | {metrics['recall_at_0_5']} |
| Falsos positivos com nota ≥ 0,5 | {metrics['false_positive_rate_at_0_5']} |

Conjunto de teste: 5.000 logins legítimos (8% viajando) e 1.000 ataques
(500 de credential stuffing, 500 de invasão dirigida).

SHA-256 do modelo: `{contract['sha256']}`
"""
    (ROOT / "ml" / "REPORT.md").write_text(report)
    print(json.dumps(metrics, indent=2))


if __name__ == "__main__":
    main()
