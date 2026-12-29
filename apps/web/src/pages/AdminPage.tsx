import { useCallback, useEffect, useState } from "react";
import { api, describeError } from "../api.ts";
import {
  Card,
  DecisionBadge,
  formatDate,
  Notice,
  RiskMeter,
  UserAgent,
} from "../components/ui.tsx";

interface Analysis {
  summary: string;
  likelyCause: string;
  recommendedActions: string[];
}

interface Incident {
  id: string;
  kind: string;
  severity: "LOW" | "MEDIUM" | "HIGH";
  status: "OPEN" | "RESOLVED";
  userEmail: string | null;
  eventCount: number;
  firstSeen: string;
  lastSeen: string;
  summary: Analysis | null;
}

interface AdminEvent {
  id: string;
  createdAt: string;
  ipAddress: string;
  userAgent: string | null;
  outcome: string;
  riskScore: number | null;
  riskDecision: string | null;
  riskReasons: string[];
  userEmail: string | null;
}

const KIND_LABELS: Record<string, string> = {
  RISK_BLOCK: "Blocked sign-in",
  RISK_STEP_UP: "Step-up requested",
  MFA_FAILURES: "Wrong second-factor codes",
};

export function AdminPage() {
  const [status, setStatus] = useState<"open" | "resolved">("open");
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await api.get<{ incidents: Incident[] }>(
        `/admin/incidents?status=${status}`,
      );
      setIncidents(result?.incidents ?? []);
    } catch (e) {
      setError(describeError(e));
    }
  }, [status]);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = {
    high: incidents.filter((i) => i.severity === "HIGH").length,
    medium: incidents.filter((i) => i.severity === "MEDIUM").length,
    low: incidents.filter((i) => i.severity === "LOW").length,
  };

  return (
    <div className="grid">
      {error !== null && <Notice tone="error">{error}</Notice>}
      <div className="kpis">
        <div className="kpi kpi-block">
          <span className="kpi-value">{counts.high}</span>
          <span className="kpi-label">High</span>
        </div>
        <div className="kpi kpi-step-up">
          <span className="kpi-value">{counts.medium}</span>
          <span className="kpi-label">Medium</span>
        </div>
        <div className="kpi kpi-allow">
          <span className="kpi-value">{counts.low}</span>
          <span className="kpi-label">Low</span>
        </div>
      </div>
      <Card
        title="Incidents"
        subtitle="Suspicious events grouped per account and type over 24 hours."
        actions={
          <div className="segmented">
            <button
              type="button"
              className={status === "open" ? "active" : ""}
              onClick={() => setStatus("open")}
            >
              Open
            </button>
            <button
              type="button"
              className={status === "resolved" ? "active" : ""}
              onClick={() => setStatus("resolved")}
            >
              Resolved
            </button>
          </div>
        }
      >
        {incidents.length === 0 ? (
          <p className="muted empty">No {status} incidents.</p>
        ) : (
          <ul className="list incidents">
            {incidents.map((incident) => (
              <li key={incident.id}>
                <button
                  type="button"
                  className={selected === incident.id ? "row selected" : "row"}
                  onClick={() =>
                    setSelected(selected === incident.id ? null : incident.id)
                  }
                >
                  <span
                    className={`sev sev-${incident.severity.toLowerCase()}`}
                  >
                    {incident.severity.toLowerCase()}
                  </span>
                  <strong>{KIND_LABELS[incident.kind] ?? incident.kind}</strong>
                  <span className="muted">
                    {incident.userEmail ?? "deleted account"}
                  </span>
                  <span className="muted">
                    {incident.eventCount} event
                    {incident.eventCount === 1 ? "" : "s"} ·{" "}
                    {formatDate(incident.lastSeen)}
                  </span>
                </button>
                {selected === incident.id && (
                  <IncidentDetail id={incident.id} onChanged={load} />
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <EventsFeed />
    </div>
  );
}

function IncidentDetail({
  id,
  onChanged,
}: {
  id: string;
  onChanged: () => void;
}) {
  const [incident, setIncident] = useState<
    (Incident & { events: AdminEvent[] }) | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setIncident(
      await api.get<Incident & { events: AdminEvent[] }>(
        `/admin/incidents/${encodeURIComponent(id)}`,
      ),
    );
  }, [id]);

  useEffect(() => {
    void load().catch((e) => setError(describeError(e)));
  }, [load]);

  const summarize = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/admin/incidents/${encodeURIComponent(id)}/summary`);
      await load();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const resolve = async () => {
    setBusy(true);
    try {
      await api.post(`/admin/incidents/${encodeURIComponent(id)}/resolve`);
      onChanged();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  if (incident === null) {
    return <div className="detail muted">Loading…</div>;
  }
  return (
    <div className="detail">
      <div className="analysis">
        <header>
          <h3>Analyst summary</h3>
          <span className="muted">
            Generated by an LLM from pseudonymized data. Review before acting.
          </span>
        </header>
        {incident.summary === null ? (
          <p className="muted">No summary yet.</p>
        ) : (
          <>
            <p>{incident.summary.summary}</p>
            <p>
              <strong>Likely cause: </strong>
              {incident.summary.likelyCause}
            </p>
            <ul>
              {incident.summary.recommendedActions.map((action) => (
                <li key={action}>{action}</li>
              ))}
            </ul>
          </>
        )}
        <div className="actions">
          <button
            type="button"
            className="secondary"
            onClick={summarize}
            disabled={busy}
          >
            {incident.summary === null ? "Summarize" : "Summarize again"}
          </button>
          {incident.status === "OPEN" && (
            <button
              type="button"
              className="primary"
              onClick={resolve}
              disabled={busy}
            >
              Mark as resolved
            </button>
          )}
        </div>
        {error !== null && <Notice tone="error">{error}</Notice>}
      </div>
      <EventsTable events={incident.events} showUser={false} />
    </div>
  );
}

function EventsFeed() {
  const [events, setEvents] = useState<AdminEvent[]>([]);

  const load = useCallback(async () => {
    const result = await api.get<{ events: AdminEvent[] }>(
      "/admin/events?limit=50",
    );
    setEvents(result?.events ?? []);
  }, []);

  useEffect(() => {
    void load().catch(() => null);
    const timer = setInterval(() => void load().catch(() => null), 15_000);
    return () => clearInterval(timer);
  }, [load]);

  return (
    <Card
      title="Live sign-in feed"
      subtitle="Last 50 attempts across all accounts, refreshed every 15 seconds."
    >
      <EventsTable events={events} showUser />
    </Card>
  );
}

function EventsTable({
  events,
  showUser,
}: {
  events: AdminEvent[];
  showUser: boolean;
}) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>When</th>
            {showUser && <th>Account</th>}
            <th>Result</th>
            <th>Risk</th>
            <th>Decision</th>
            <th>IP</th>
            <th>Device</th>
          </tr>
        </thead>
        <tbody>
          {events.map((e) => (
            <tr key={e.id}>
              <td>{formatDate(e.createdAt)}</td>
              {showUser && (
                <td>{e.userEmail ?? <span className="muted">unknown</span>}</td>
              )}
              <td>{e.outcome.replaceAll("_", " ").toLowerCase()}</td>
              <td>
                <RiskMeter score={e.riskScore} />
              </td>
              <td>
                <DecisionBadge decision={e.riskDecision} />
              </td>
              <td>{e.ipAddress}</td>
              <td>
                <UserAgent value={e.userAgent} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
