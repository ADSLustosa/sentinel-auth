# Relatório do modelo de anomalia (anomaly-v1)

Gerado por `ml/train.py` (semente 20261226). Dados sintéticos; os números medem
o modelo contra os cenários simulados, não contra tráfego real.

| Métrica | Valor |
| --- | --- |
| ROC-AUC | 0.9976 |
| PR-AUC | 0.9912 |
| Precisão com nota ≥ 0,5 | 0.9712 |
| Recall com nota ≥ 0,5 | 0.944 |
| Falsos positivos com nota ≥ 0,5 | 0.0056 |

Conjunto de teste: 5.000 logins legítimos (8% viajando) e 1.000 ataques
(500 de credential stuffing, 500 de invasão dirigida).

SHA-256 do modelo: `8499ddaec7215908aec14b273c77cef93c191246606c0493082695a5c19f9760`
