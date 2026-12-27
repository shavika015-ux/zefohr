import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useSession } from "../lib/session";
import { buildGettingStartedSteps, loadSnapshot } from "../pages/setup-journey";

export const COMPANY_UPDATED_EVENT = "zefohr:company-updated";

// The header and My profile can both ask at once; share that one request.
let pendingSnapshot: ReturnType<typeof loadSnapshot> | null = null;
const sharedSnapshot = () => pendingSnapshot ??= loadSnapshot().finally(() => { pendingSnapshot = null; });

export function useSetupSteps() {
  const { user } = useSession();
  const [setup, setSetup] = useState<{ snapshot: Awaited<ReturnType<typeof loadSnapshot>>; steps: ReturnType<typeof buildGettingStartedSteps> } | null>(null);
  useEffect(() => {
    let active = true;
    const load = () => {
      void sharedSnapshot()
        .then((snapshot) => {
          if (active) setSetup({ snapshot, steps: buildGettingStartedSteps(snapshot, user?.fullName, user?.enabledModules) });
        })
        .catch(() => { if (active) setSetup(null); });
    };
    load();
    window.addEventListener(COMPANY_UPDATED_EVENT, load);
    return () => { active = false; window.removeEventListener(COMPANY_UPDATED_EVENT, load); };
  }, [user?.id, user?.fullName, user?.enabledModules]);
  return setup;
}

export function SetupProgress() {
  const steps = useSetupSteps()?.steps;
  if (!steps) return null;
  const done = steps.filter((step) => step.status === "done").length;
  const next = steps.find((step) => step.status !== "done");
  const nextHref = next?.actions[0]?.href ?? "/getting-started";
  return (
    <div className="setup-progress">
      <div><strong>Setup progress</strong><span>{done} of {steps.length} steps</span></div>
      <span className="setup-progress-bar" role="progressbar" aria-label="Organization setup" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done}>
        {steps.map((step) => <i key={step.number} className={step.status === "done" ? "is-done" : ""} />)}
      </span>
      {next
        ? <Link href={nextHref}>Continue setup</Link>
        : <Link href="/getting-started">Review setup</Link>}
    </div>
  );
}
