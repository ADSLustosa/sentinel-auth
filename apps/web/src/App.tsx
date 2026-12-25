import { useCallback, useEffect, useState } from "react";
import { ApiError, api } from "./api.ts";
import { Logo } from "./components/ui.tsx";
import { AccountPage } from "./pages/AccountPage.tsx";
import { AdminPage } from "./pages/AdminPage.tsx";
import { SignInPage } from "./pages/SignInPage.tsx";

export interface Me {
  readonly id: string;
  readonly email: string;
  readonly role: "USER" | "ADMIN";
  readonly totp: boolean;
  readonly passkeys: number;
}

type View = "account" | "admin";

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [view, setView] = useState<View>("account");

  const refresh = useCallback(async () => {
    try {
      setMe(await api.get<Me>("/auth/me"));
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setMe(null);
        return;
      }
      setMe(null);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const signOut = async () => {
    await api.post("/auth/sign-out").catch(() => null);
    setView("account");
    setMe(null);
  };

  if (me === undefined) {
    return (
      <div className="splash" aria-busy="true">
        <Logo size={44} />
      </div>
    );
  }
  if (me === null) {
    return <SignInPage onSignedIn={refresh} />;
  }
  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <Logo />
          <span>
            sentinel<span className="brand-accent">-auth</span>
          </span>
        </div>
        <nav className="tabs" aria-label="Main">
          <button
            type="button"
            className={view === "account" ? "tab active" : "tab"}
            onClick={() => setView("account")}
          >
            My account
          </button>
          {me.role === "ADMIN" && (
            <button
              type="button"
              className={view === "admin" ? "tab active" : "tab"}
              onClick={() => setView("admin")}
            >
              Security console
            </button>
          )}
        </nav>
        <div className="who">
          <span className="muted">{me.email}</span>
          <button type="button" className="ghost" onClick={signOut}>
            Sign out
          </button>
        </div>
      </header>
      <main className="content">
        {view === "admin" && me.role === "ADMIN" ? (
          <AdminPage />
        ) : (
          <AccountPage me={me} onChanged={refresh} />
        )}
      </main>
    </div>
  );
}
