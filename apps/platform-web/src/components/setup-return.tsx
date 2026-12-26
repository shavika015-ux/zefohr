import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Link, useLocation } from "wouter";

const KEY = "zefohr.setup-return";
const setupScreens = ["/getting-started", "/company-setup", "/go-live-check", "/", "/organization", "/login"];

/** Remember where in the setup flow the user was before opening another screen. */
export function rememberSetupStep(href: string, label: string) {
  sessionStorage.setItem(KEY, JSON.stringify({ href, label }));
}

export function SetupReturnBar() {
  const [location] = useLocation();
  const [target, setTarget] = useState<{ href: string; label: string } | null>(null);
  useEffect(() => {
    if (setupScreens.includes(location)) {
      sessionStorage.removeItem(KEY);
      setTarget(null);
      return;
    }
    try { setTarget(JSON.parse(sessionStorage.getItem(KEY) ?? "null")); } catch { setTarget(null); }
  }, [location]);
  if (!target) return null;
  return <div className="setup-return-bar">
    <span>You are completing setup</span>
    <Link href={target.href}><ArrowLeft size={14} aria-hidden="true" />Back to {target.label}</Link>
  </div>;
}
