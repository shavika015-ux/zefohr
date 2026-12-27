import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, ApiError, clearCsrf, setActiveRolePreference } from "./api";
import type { User } from "./types";

type State = "loading" | "setup" | "signed_out" | "signed_in" | "error";
interface SessionContextValue {
  state: State;
  user: User | null;
  error: string;
  /** Pass `quiet` to refresh the user while the current screen stays open. */
  reload: (quiet?: boolean) => Promise<void>;
  login: (identifier: string, password: string) => Promise<{ mfaRequired: boolean; challengeToken?: string }>;
  completeMfa: (challengeToken: string, code: string) => Promise<void>;
  logout: () => Promise<void>;
}
const Context = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>("loading");
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState("");
  const generation = useRef(0);

  const reload = useCallback(async (quiet = false) => {
    const current = ++generation.current;
    if (!quiet) setState("loading");
    setError("");
    try {
      const response = await fetch("/platform/api/v1/readyz", {
        credentials: "same-origin", cache: "no-store",
      });
      const health = await response.json().catch(() => null);
      if (current !== generation.current) return;
      if (health?.reason === "platform_database_not_configured") {
        setState("setup");
        return;
      }
      if (!response.ok) throw new Error("The platform database is currently unavailable.");
      const session = await api<{ user: User }>("/auth/me");
      if (current !== generation.current) return;
      setActiveRolePreference(session.user.activeRoleCode ?? null);
      setUser(session.user);
      setState("signed_in");
    } catch (problem) {
      if (current !== generation.current) return;
      setUser(null);
      if (problem instanceof ApiError && problem.status === 401) {
        setActiveRolePreference(null);
        setState("signed_out");
      } else {
        setError(problem instanceof Error ? problem.message : "The platform is currently unavailable.");
        setState("error");
      }
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    const expire = () => { ++generation.current; clearCsrf(); setActiveRolePreference(null); setUser(null); setState("signed_out"); };
    window.addEventListener("platform:session-expired", expire);
    return () => window.removeEventListener("platform:session-expired", expire);
  }, []);

  const login = async (identifier: string, password: string) => {
    setActiveRolePreference(null);
    const result = await api<{ user?: User; mfa_required?: boolean; challenge_token?: string }>("/auth/login", {
      method: "POST", body: JSON.stringify({ identifier, password }),
    }, false);
    if (result.mfa_required && result.challenge_token) {
      return { mfaRequired: true, challengeToken: result.challenge_token };
    }
    if (!result.user) throw new Error("Sign in could not be completed.");
    const session = await api<{ user: User }>("/auth/me");
    ++generation.current;
    setActiveRolePreference(session.user.activeRoleCode ?? null);
    setUser(session.user);
    setState("signed_in");
    return { mfaRequired: false };
  };
  const completeMfa = async (challengeToken: string, code: string) => {
    await api<{ user: User }>("/auth/login/mfa", {
      method: "POST", body: JSON.stringify({ challenge_token: challengeToken, code }),
    }, false);
    const result = await api<{ user: User }>("/auth/me");
    ++generation.current;
    setActiveRolePreference(result.user.activeRoleCode ?? null);
    setUser(result.user);
    setState("signed_in");
  };
  const logout = async () => {
    await api("/auth/logout", { method: "POST" });
    ++generation.current;
    clearCsrf();
    setActiveRolePreference(null);
    setUser(null);
    setState("signed_out");
  };
  return <Context.Provider value={{ state, user, error, reload, login, completeMfa, logout }}>{children}</Context.Provider>;
}

export function useSession() {
  const context = useContext(Context);
  if (!context) throw new Error("Session provider is required.");
  return context;
}
