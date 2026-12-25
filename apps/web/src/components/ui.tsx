import type { ReactNode } from "react";

/** Marca do produto: escudo com o gradiente da identidade visual. */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id="logo-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#22D3EE" />
          <stop offset="1" stopColor="#8B5CF6" />
        </linearGradient>
      </defs>
      <path
        d="M16 2 4 7v8c0 7.4 5.1 13.4 12 15 6.9-1.6 12-7.6 12-15V7z"
        fill="url(#logo-g)"
      />
      <path
        d="m11 16 3.5 3.5L21.5 12"
        fill="none"
        stroke="#070B18"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Card({
  title,
  subtitle,
  actions,
  children,
}: {
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="card">
      {title !== undefined && (
        <header className="card-head">
          <div>
            <h2>{title}</h2>
            {subtitle !== undefined && <p className="muted">{subtitle}</p>}
          </div>
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

export function Notice({
  tone,
  children,
}: {
  tone: "error" | "success" | "info";
  children: ReactNode;
}) {
  return (
    <div
      className={`notice notice-${tone}`}
      role={tone === "error" ? "alert" : "status"}
    >
      {children}
    </div>
  );
}

const DECISION_TONE: Record<string, string> = {
  ALLOW: "allow",
  STEP_UP: "step-up",
  BLOCK: "block",
};

export function DecisionBadge({ decision }: { decision: string | null }) {
  if (decision === null) return <span className="badge">—</span>;
  return (
    <span className={`badge badge-${DECISION_TONE[decision] ?? "neutral"}`}>
      {decision.replace("_", "-").toLowerCase()}
    </span>
  );
}

export function RiskMeter({ score }: { score: number | null }) {
  if (score === null) return <span className="muted">—</span>;
  const tone = score >= 70 ? "block" : score >= 30 ? "step-up" : "allow";
  return (
    <span className="meter" title={`Risk ${score}/100`}>
      <span
        className={`meter-bar meter-${tone}`}
        style={{ width: `${score}%` }}
      />
      <span className="meter-value">{score}</span>
    </span>
  );
}

export const formatDate = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

/** User-Agent curto e legível; o texto completo fica no title. */
export function UserAgent({ value }: { value: string | null }) {
  if (value === null) return <span className="muted">unknown</span>;
  const short = value.length > 48 ? `${value.slice(0, 48)}…` : value;
  return <span title={value}>{short}</span>;
}
