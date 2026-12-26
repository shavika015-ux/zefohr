import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, LockKeyhole } from "lucide-react";
import { Link, useLocation } from "wouter";
import { PageHeading } from "../components/workspace-layout";
import { LoginBrandCarousel } from "../components/login-brand-carousel";
import { useSession } from "../lib/session";
import { api } from "../lib/api";

export function LoginPage() {
  const session = useSession();
  const [, navigate] = useLocation();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [step, setStep] = useState<"identifier" | "password" | "mfa">("identifier");
  const [challengeToken, setChallengeToken] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [mfaUseRecovery, setMfaUseRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [hostWorkspaceName, setHostWorkspaceName] = useState("");
  const mfaCodeReady = mfaUseRecovery
    ? /^(?:[A-F0-9]{32}|(?:[A-F0-9]{8}-){3}[A-F0-9]{8})$/.test(mfaCode)
    : /^\d{6}$/.test(mfaCode);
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
    try {
      const result = await session.login(identifier,password);
      if (result.mfaRequired && result.challengeToken) {
        setChallengeToken(result.challengeToken);
        setPassword("");
        setMfaCode("");
        setMfaUseRecovery(false);
        setStep("mfa");
      } else {
        setPassword("");
        navigate("/");
      }
    }
    catch (problem) { setError(problem instanceof Error ? problem.message : "Sign in failed."); }
    finally { setBusy(false); }
  };
  const submitMfa = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError("");
    try {
      await session.completeMfa(challengeToken,mfaCode);
      setChallengeToken(""); setMfaCode(""); navigate("/");
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Authenticator verification failed."); }
    finally { setBusy(false); }
  };
  return <>
    <main className="platform-login-screen">
      <LoginBrandCarousel />

      <section className="platform-login-main" aria-label="Sign in">
        <div className="platform-login-card">
          <img className="platform-login-logo" src="/platform/brand/zefohr-logo.svg" alt="ZefoHR" />
          <h2>Sign in</h2>
          <p className="platform-login-subtitle">
            {step === "identifier" ? "to access ZefoHR" : hostWorkspaceName ? `to ${hostWorkspaceName}` : "to access your workspace"}
          </p>

          {session.state === "setup" && <div className="warning-banner">The platform database is not configured yet. Sign in will be available after setup.</div>}
          {error && <p className="platform-login-error" role="alert">{error}</p>}

          {step === "identifier" ? (
            <form className="platform-login-form" onSubmit={(event) => {
              event.preventDefault();
              setError("");
              setStep("password");
            }}>
              <label htmlFor="platform-login-identifier">Email address or employee ID</label>
              <input
                id="platform-login-identifier"
                type="text"
                autoComplete="username"
                placeholder="name@company.com"
                value={identifier}
                onChange={(event) => setIdentifier(event.target.value)}
                required
                maxLength={254}
                disabled={session.state === "setup"}
              />
              <button className="platform-login-next" type="submit" disabled={session.state === "setup"}>
                Next
              </button>
            </form>
          ) : step === "password" ? (
            <form className="platform-login-form" onSubmit={(event) => void submit(event)}>
              <div className="platform-login-identity">
                <span>{identifier}</span>
                <button type="button" onClick={() => { setError(""); setPassword(""); setStep("identifier"); }}>Change</button>
              </div>
              <label htmlFor="platform-login-password">Password</label>
              <input
                id="platform-login-password"
                type="password"
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                maxLength={128}
                autoFocus
              />
              <button className="platform-login-next" type="submit" disabled={busy || session.state === "setup"}>
                {busy ? "Signing in…" : "Sign in"}
              </button>
              <Link href="/set-password" className="platform-login-setup-link">Forgot password or need a setup link?</Link>
            </form>
          ) : (
            <form className="platform-login-form" onSubmit={(event) => void submitMfa(event)}>
              <div className="platform-login-identity">
                <span>{identifier}</span>
                <button type="button" onClick={() => { setError(""); setMfaCode(""); setChallengeToken(""); setStep("identifier"); }}>Change account</button>
              </div>
              <label htmlFor="platform-login-mfa-code">{mfaUseRecovery ? "Recovery code" : "Authenticator code"}</label>
              <input
                id="platform-login-mfa-code"
                type="text"
                inputMode={mfaUseRecovery ? "text" : "numeric"}
                autoComplete={mfaUseRecovery ? "off" : "one-time-code"}
                pattern={mfaUseRecovery ? "(?:[A-Fa-f0-9]{32}|(?:[A-Fa-f0-9]{8}-){3}[A-Fa-f0-9]{8})" : "[0-9]{6}"}
                maxLength={mfaUseRecovery ? 39 : 6}
                value={mfaCode}
                onChange={(event) => setMfaCode(mfaUseRecovery
                  ? event.target.value.toUpperCase().replace(/[^A-F0-9-]/g,"").slice(0,39)
                  : event.target.value.replace(/\D/g,"").slice(0,6))}
                required
                autoFocus
              />
              <p className="platform-login-recovery-note">{mfaUseRecovery ? "Each recovery code can be used once." : "You can use a saved recovery code if you lose access to your authenticator."}</p>
              <button className="platform-login-next" type="submit" disabled={busy || !mfaCodeReady}>
                {busy ? "Verifying…" : "Verify and sign in"}
              </button>
              <button className="platform-login-back" type="button" onClick={() => { setMfaUseRecovery(!mfaUseRecovery); setMfaCode(""); setError(""); }}>
                {mfaUseRecovery ? "Use an authenticator code" : "Use a recovery code"}
              </button>
              <button className="platform-login-back" type="button" onClick={() => { setError(""); setMfaCode(""); setStep("password"); }}>
                Back to password
              </button>
            </form>
          )}

          <div className="platform-login-divider"><span>Or sign in using</span></div>
          <div className="platform-login-providers" aria-label="Other sign-in providers">
            {["Google", "Microsoft", "Apple"].map((provider) => (
              <button key={provider} type="button" disabled title={`${provider} sign-in is not connected yet`}>
                {provider}
              </button>
            ))}
          </div>
          <p className="platform-login-signup">
            Don’t have an account? <a href="/register?mode=trial">Sign up now</a>
          </p>
          <Link href="/set-password" className="platform-login-password-link">Set up your account password</Link>
          <p className="platform-login-workspace-note">
            {hostWorkspaceName ? `Company workspace: ${hostWorkspaceName}` : "Your platform account is separate from the website admin account."}
          </p>
        </div>
      </section>
    </main>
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
