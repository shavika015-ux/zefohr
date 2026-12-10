import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, LockKeyhole } from "lucide-react";
import { Link, useLocation } from "wouter";
import { PageHeading } from "../components/workspace-layout";
import { useSession } from "../lib/session";
import { api } from "../lib/api";

export function LoginPage() {
  const session = useSession();
  const [, navigate] = useLocation();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [hostWorkspaceName, setHostWorkspaceName] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/v1/platform/tenant/resolve", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: "{}",
      signal: controller.signal,
    }).then((response) => response.ok ? response.json() : null)
      .then((result) => {
        if (result?.found === true && typeof result.workspace_name === "string") {
          setHostWorkspaceName(result.workspace_name);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError("");
    try { await session.login(identifier, password); setPassword(""); navigate("/"); }
    catch (problem) { setError(problem instanceof Error ? problem.message : "Sign in failed."); }
    finally { setBusy(false); }
  };
  return <>
      <PageHeading title={hostWorkspaceName ? `Welcome to ${hostWorkspaceName}` : "Welcome to your workspace"} description="Manage employee records, departments and your ZefoHR subscription in one place." />
    <section className="auth-card"><span className="state-icon"><LockKeyhole size={25} /></span><h2>Sign in to ZefoHR</h2><p>{hostWorkspaceName ? `Company workspace: ${hostWorkspaceName}.` : "Your platform account is separate from the website admin account."}</p>
      {session.state === "setup" && <div className="warning-banner">The platform database is not configured yet. Sign in will be available after setup.</div>}
      <form onSubmit={(event) => void submit(event)}>
        <label>Email address or Employee ID<input type="text" autoComplete="username" value={identifier} onChange={(event) => setIdentifier(event.target.value)} required maxLength={254} /><small>If the same employee ID is used in multiple workspaces, sign in with email.</small></label>
        <label>Password<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required maxLength={128} /></label>
        {error && <p className="error-banner" role="alert">{error}</p>}
        <button className="primary-button" type="submit" disabled={busy || session.state === "setup"}>{busy ? "Signing in…" : "Sign in"}<ArrowRight size={15} /></button>
      </form>
      <Link href="/set-password" className="text-link">Set up your account password</Link>
    </section>
  </>;
}

export function SetPasswordPage() {
  const token = new URLSearchParams(window.location.search).get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError(""); setMessage("");
    if (token && password !== confirmation) { setError("The passwords do not match."); return; }
    setBusy(true);
    try {
      const result = await api<{ message: string }>(token ? "/auth/password/setup" : "/auth/password/setup/resend", {
        method: "POST", body: JSON.stringify(token ? { token, password } : { email }),
      }, false);
      setMessage(result.message);
      if (token) {
        setSuccess(true); setPassword(""); setConfirmation("");
        window.history.replaceState(null, "", "/platform/set-password");
      }
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Could not complete this request."); }
    finally { setBusy(false); }
  };
  return <>
    <PageHeading title="Set your password" description="One secure account for your ZefoHR workspace." />
    <section className="auth-card"><span className="state-icon"><LockKeyhole size={25} /></span><h2>{success ? "Your password is ready" : token ? "Choose a strong password" : "Request a setup link"}</h2>
      <p>{token ? "Use at least 12 characters, including uppercase and lowercase letters and a number." : "Enter your signup email. If your account is awaiting setup, we’ll send a one-time link."}</p>
      {message && <p className="success-banner" role="status">{message}</p>}
      {!success && <form onSubmit={(event) => void submit(event)}>
        {token ? <><label>New password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={12} maxLength={128} required /></label><label>Confirm password<input type="password" value={confirmation} onChange={(e) => setConfirmation(e.target.value)} autoComplete="new-password" minLength={12} maxLength={128} required /></label></> : <label>Email address<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" maxLength={254} required /></label>}
        {error && <p className="error-banner" role="alert">{error}</p>}<button className="primary-button" disabled={busy}>{busy ? "Please wait…" : token ? "Set password" : "Send setup link"}</button>
      </form>}
      <Link href="/login" className="text-link">Go to sign in <ArrowRight size={14} /></Link>
    </section>
  </>;
}
