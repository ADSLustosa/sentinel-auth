import { startRegistration } from "@simplewebauthn/browser";
import QRCode from "qrcode";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import type { Me } from "../App.tsx";
import { api, describeError } from "../api.ts";
import {
  Card,
  DecisionBadge,
  formatDate,
  Notice,
  RiskMeter,
  UserAgent,
} from "../components/ui.tsx";

interface Session {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  ipAddress: string;
  userAgent: string | null;
  current: boolean;
}

interface ActivityEvent {
  createdAt: string;
  ipAddress: string;
  userAgent: string | null;
  outcome: string;
  riskScore: number | null;
  riskDecision: string | null;
  riskReasons: string[];
}

interface Passkey {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

const REASON_LABELS: Record<string, string> = {
  first_sign_in: "First sign-in",
  new_device: "New device",
  new_network: "New network",
  recent_failures: "Recent failed attempts",
  credential_stuffing_wave: "Attack wave in progress",
  anomalous_pattern: "Unusual pattern",
  no_second_factor: "No second factor to ask",
};

export function AccountPage({
  me,
  onChanged,
}: {
  me: Me;
  onChanged: () => void;
}) {
  return (
    <div className="grid">
      <SecurityOverview me={me} />
      <TotpCard me={me} onChanged={onChanged} />
      <PasskeysCard onChanged={onChanged} />
      <SessionsCard />
      <ActivityCard />
    </div>
  );
}

function SecurityOverview({ me }: { me: Me }) {
  const protectedAccount = me.totp || me.passkeys > 0;
  return (
    <Card title="Account protection">
      <div className={protectedAccount ? "status ok" : "status warn"}>
        <strong>
          {protectedAccount
            ? "Two-step protection is on"
            : "Only a password protects this account"}
        </strong>
        <span className="muted">
          {protectedAccount
            ? "A stolen password alone cannot open your account."
            : "Add an authenticator app or a passkey below."}
        </span>
      </div>
      <dl className="facts">
        <div>
          <dt>Authenticator app</dt>
          <dd>{me.totp ? "On" : "Off"}</dd>
        </div>
        <div>
          <dt>Passkeys</dt>
          <dd>{me.passkeys}</dd>
        </div>
        <div>
          <dt>Role</dt>
          <dd>{me.role === "ADMIN" ? "Administrator" : "User"}</dd>
        </div>
      </dl>
    </Card>
  );
}

function TotpCard({ me, onChanged }: { me: Me; onChanged: () => void }) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(
    null,
  );
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const start = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const result = await api.post<{ secret: string; otpauthUri: string }>(
        "/auth/mfa/totp/setup",
        { password },
      );
      setPassword("");
      if (result === null) return;
      const qr = await QRCode.toDataURL(result.otpauthUri, {
        margin: 1,
        width: 192,
      });
      setSetup({ secret: result.secret, qr });
    });
  };

  const confirm = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const result = await api.post<{ recoveryCodes: string[] }>(
        "/auth/mfa/totp/confirm",
        { code },
      );
      setCode("");
      setSetup(null);
      setCodes(result?.recoveryCodes ?? null);
      onChanged();
    });
  };

  const regenerate = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const result = await api.post<{ recoveryCodes: string[] }>(
        "/auth/mfa/recovery-codes",
        { password, code },
      );
      setPassword("");
      setCode("");
      setCodes(result?.recoveryCodes ?? null);
    });
  };

  const disable = () =>
    run(async () => {
      await api.post("/auth/mfa/totp/disable", { password, code });
      setPassword("");
      setCode("");
      setCodes(null);
      onChanged();
    });

  return (
    <Card
      title="Authenticator app"
      subtitle="Codes from Google Authenticator, Microsoft Authenticator, 1Password and similar apps."
    >
      {codes !== null && (
        <div className="recovery">
          <Notice tone="info">
            Save these recovery codes somewhere safe. Each works once, and they
            will not be shown again.
          </Notice>
          <ol className="codes">
            {codes.map((c) => (
              <li key={c}>
                <code>{c}</code>
              </li>
            ))}
          </ol>
          <button
            type="button"
            className="ghost"
            onClick={() => setCodes(null)}
          >
            I saved them
          </button>
        </div>
      )}
      {!me.totp && setup === null && (
        <form onSubmit={start} className="inline-form">
          <label>
            Confirm your password
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          <button type="submit" className="primary" disabled={busy}>
            Set up
          </button>
        </form>
      )}
      {setup !== null && (
        <form onSubmit={confirm} className="setup">
          <img
            src={setup.qr}
            alt="QR code for the authenticator app"
            width={192}
            height={192}
          />
          <div className="stack">
            <p className="muted">
              Scan the code with your app, or type this key:
            </p>
            <code className="secret">{setup.secret}</code>
            <label>
              Code shown in the app
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
              />
            </label>
            <button type="submit" className="primary" disabled={busy}>
              Turn on
            </button>
          </div>
        </form>
      )}
      {me.totp && (
        <form onSubmit={regenerate} className="inline-form">
          <label>
            Password
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          <label>
            Current code
            <input
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
            />
          </label>
          <button type="submit" className="secondary" disabled={busy}>
            New recovery codes
          </button>
          <button
            type="button"
            className="danger"
            onClick={disable}
            disabled={busy}
          >
            Turn off
          </button>
        </form>
      )}
      {error !== null && <Notice tone="error">{error}</Notice>}
    </Card>
  );
}

function PasskeysCard({ onChanged }: { onChanged: () => void }) {
  const [passkeys, setPasskeys] = useState<Passkey[]>([]);
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const result = await api.get<{ passkeys: Passkey[] }>("/auth/passkeys");
    setPasskeys(result?.passkeys ?? []);
  }, []);

  useEffect(() => {
    void load().catch(() => null);
  }, [load]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const optionsJSON = await api.post<
        Parameters<typeof startRegistration>[0]["optionsJSON"]
      >("/auth/passkeys/registration/options", { password });
      setPassword("");
      if (optionsJSON === null) return;
      const response = await startRegistration({ optionsJSON });
      await api.post("/auth/passkeys/registration/verify", {
        name: name.trim() || "Passkey",
        response,
      });
      setName("");
      await load();
      onChanged();
    });
  };

  const remove = (id: string) =>
    run(async () => {
      await api.delete(`/auth/passkeys/${encodeURIComponent(id)}`, {
        password,
      });
      setPassword("");
      await load();
      onChanged();
    });

  return (
    <Card
      title="Passkeys"
      subtitle="Sign in with your fingerprint, face or device PIN. Phishing sites cannot use them."
    >
      {passkeys.length > 0 && (
        <ul className="list">
          {passkeys.map((p) => (
            <li key={p.id}>
              <div>
                <strong>{p.name}</strong>
                <span className="muted">
                  Added {formatDate(p.createdAt)}
                  {p.lastUsedAt !== null &&
                    ` · last used ${formatDate(p.lastUsedAt)}`}
                </span>
              </div>
              <button
                type="button"
                className="ghost"
                onClick={() => remove(p.id)}
                disabled={busy || password === ""}
                title={password === "" ? "Type your password first" : undefined}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={add} className="inline-form">
        <label>
          Name
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={64}
            placeholder="Work laptop"
          />
        </label>
        <label>
          Password
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        <button type="submit" className="primary" disabled={busy}>
          Add a passkey
        </button>
      </form>
      {error !== null && <Notice tone="error">{error}</Notice>}
    </Card>
  );
}

function SessionsCard() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await api.get<{ sessions: Session[] }>("/auth/sessions");
    setSessions(result?.sessions ?? []);
  }, []);

  useEffect(() => {
    void load().catch((e) => setError(describeError(e)));
  }, [load]);

  const revoke = async (id: string) => {
    setError(null);
    try {
      await api.delete(`/auth/sessions/${encodeURIComponent(id)}`);
      await load();
    } catch (e) {
      setError(describeError(e));
    }
  };

  const revokeOthers = async () => {
    setError(null);
    try {
      await api.delete("/auth/sessions");
      await load();
    } catch (e) {
      setError(describeError(e));
    }
  };

  return (
    <Card
      title="Signed-in devices"
      subtitle="End any session you do not recognize."
      actions={
        sessions.length > 1 ? (
          <button type="button" className="ghost" onClick={revokeOthers}>
            Sign out other devices
          </button>
        ) : undefined
      }
    >
      <ul className="list">
        {sessions.map((s) => (
          <li key={s.id}>
            <div>
              <strong>
                <UserAgent value={s.userAgent} />
                {s.current && (
                  <span className="badge badge-allow">this device</span>
                )}
              </strong>
              <span className="muted">
                {s.ipAddress} · last active {formatDate(s.lastSeenAt)}
              </span>
            </div>
            {!s.current && (
              <button
                type="button"
                className="ghost"
                onClick={() => revoke(s.id)}
              >
                End
              </button>
            )}
          </li>
        ))}
      </ul>
      {error !== null && <Notice tone="error">{error}</Notice>}
    </Card>
  );
}

function ActivityCard() {
  const [events, setEvents] = useState<ActivityEvent[]>([]);

  useEffect(() => {
    void api
      .get<{ events: ActivityEvent[] }>("/auth/activity")
      .then((result) => setEvents(result?.events ?? []))
      .catch(() => null);
  }, []);

  return (
    <Card
      title="Recent sign-in activity"
      subtitle="Your last 50 attempts and how risky each one looked."
    >
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Result</th>
              <th>Risk</th>
              <th>Decision</th>
              <th>Why</th>
              <th>From</th>
            </tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <tr key={`${e.createdAt}-${e.outcome}`}>
                <td>{formatDate(e.createdAt)}</td>
                <td>{e.outcome.replaceAll("_", " ").toLowerCase()}</td>
                <td>
                  <RiskMeter score={e.riskScore} />
                </td>
                <td>
                  <DecisionBadge decision={e.riskDecision} />
                </td>
                <td className="reasons">
                  {e.riskReasons.map((r) => REASON_LABELS[r] ?? r).join(", ") ||
                    "—"}
                </td>
                <td>{e.ipAddress}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
