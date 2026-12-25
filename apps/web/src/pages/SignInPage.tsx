import { startAuthentication } from "@simplewebauthn/browser";
import { type FormEvent, useState } from "react";
import { api, describeError } from "../api.ts";
import { Logo, Notice } from "../components/ui.tsx";

type Step = "password" | "mfa" | "sign-up";

export function SignInPage({ onSignedIn }: { onSignedIn: () => void }) {
  const [step, setStep] = useState<Step>("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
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

  const signIn = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const result = await api.post<{ status?: string }>("/auth/sign-in", {
        email,
        password,
      });
      setPassword("");
      if (result?.status === "mfa_required") {
        setStep("mfa");
        return;
      }
      onSignedIn();
    });
  };

  const verify = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await api.post("/auth/mfa/verify", { code });
      setCode("");
      onSignedIn();
    });
  };

  const signUp = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await api.post("/auth/sign-up", { email, password });
      setPassword("");
      setStep("password");
      setInfo("If this email can be used, the account is ready. Sign in.");
    });
  };

  const passkey = () =>
    run(async () => {
      const optionsJSON = await api.post<
        Parameters<typeof startAuthentication>[0]["optionsJSON"]
      >("/auth/passkeys/sign-in/options");
      if (optionsJSON === null) return;
      const response = await startAuthentication({ optionsJSON });
      await api.post("/auth/passkeys/sign-in/verify", { response });
      onSignedIn();
    });

  return (
    <div className="auth">
      <aside className="auth-hero">
        <div className="brand brand-lg">
          <Logo size={40} />
          <span>
            sentinel<span className="brand-accent">-auth</span>
          </span>
        </div>
        <h1>Sign-in that notices when something is off.</h1>
        <p className="muted">
          Every attempt is scored for risk. Familiar sign-ins go straight
          through; unusual ones ask for more; attacks are stopped.
        </p>
        <ul className="hero-points">
          <li>Passkeys and authenticator apps</li>
          <li>Risk engine with rules and an anomaly model</li>
          <li>Incident summaries for the security team</li>
        </ul>
      </aside>

      <section className="auth-panel">
        {step === "mfa" ? (
          <form onSubmit={verify} className="stack">
            <h2>Two-step verification</h2>
            <p className="muted">
              Enter the 6-digit code from your authenticator app, or one of your
              recovery codes.
            </p>
            <label>
              Code
              <input
                autoComplete="one-time-code"
                inputMode="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                maxLength={32}
                required
              />
            </label>
            {error !== null && <Notice tone="error">{error}</Notice>}
            <button type="submit" className="primary" disabled={busy}>
              Verify
            </button>
            <button
              type="button"
              className="link"
              onClick={() => setStep("password")}
            >
              Start over
            </button>
          </form>
        ) : (
          <form
            onSubmit={step === "sign-up" ? signUp : signIn}
            className="stack"
          >
            <h2>{step === "sign-up" ? "Create an account" : "Sign in"}</h2>
            <label>
              Email
              <input
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                maxLength={254}
                required
              />
            </label>
            <label>
              Password
              <input
                type="password"
                autoComplete={
                  step === "sign-up" ? "new-password" : "current-password"
                }
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={step === "sign-up" ? 15 : undefined}
                maxLength={512}
                required
              />
              {step === "sign-up" && (
                <span className="hint">
                  At least 15 characters. A short sentence works well.
                </span>
              )}
            </label>
            {info !== null && <Notice tone="success">{info}</Notice>}
            {error !== null && <Notice tone="error">{error}</Notice>}
            <button type="submit" className="primary" disabled={busy}>
              {step === "sign-up" ? "Create account" : "Sign in"}
            </button>
            {step === "password" && (
              <button
                type="button"
                className="secondary"
                onClick={passkey}
                disabled={busy}
              >
                Sign in with a passkey
              </button>
            )}
            <button
              type="button"
              className="link"
              onClick={() => {
                setError(null);
                setInfo(null);
                setStep(step === "sign-up" ? "password" : "sign-up");
              }}
            >
              {step === "sign-up"
                ? "I already have an account"
                : "Create an account"}
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
