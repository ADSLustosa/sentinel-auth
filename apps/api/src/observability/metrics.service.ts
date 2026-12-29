import { Injectable } from "@nestjs/common";

type Labels = Readonly<Record<string, string>>;

interface Counter {
  readonly help: string;
  readonly values: Map<string, number>;
}

const escapeLabel = (value: string): string =>
  value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");

/**
 * Contadores no formato de texto do Prometheus, em memória, por instância.
 * Sem biblioteca: só contadores com rótulos de valores conhecidos (nada que
 * venha do usuário vira rótulo, o que manteria a cardinalidade sob controle).
 */
@Injectable()
export class MetricsService {
  private readonly counters = new Map<string, Counter>([
    [
      "sentinel_sign_in_attempts_total",
      { help: "Sign-in attempts by outcome.", values: new Map() },
    ],
    [
      "sentinel_risk_decisions_total",
      { help: "Risk engine decisions.", values: new Map() },
    ],
  ]);

  increment(name: string, labels: Labels): void {
    const counter = this.counters.get(name);
    if (counter === undefined) {
      throw new Error(`Unknown counter ${name}`);
    }
    const key = Object.entries(labels)
      .map(([label, value]) => `${label}="${escapeLabel(value)}"`)
      .join(",");
    counter.values.set(key, (counter.values.get(key) ?? 0) + 1);
  }

  render(): string {
    const lines: string[] = [];
    for (const [name, counter] of this.counters) {
      lines.push(`# HELP ${name} ${counter.help}`, `# TYPE ${name} counter`);
      for (const [labels, value] of counter.values) {
        lines.push(`${name}{${labels}} ${value}`);
      }
    }
    return `${lines.join("\n")}\n`;
  }
}
