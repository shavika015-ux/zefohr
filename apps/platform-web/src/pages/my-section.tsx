import type { ReactNode } from "react";
import { EmptyState, LoadingState } from "../components/ui";
import type { Loaded } from "./my-profile-data";

/** Shows why a section is empty, still loading or failed; otherwise its content. */
export function Section({ source, children }: { source: Loaded<unknown>; children: ReactNode }) {
  if (source.off) return <EmptyState title="Not available">{source.off}</EmptyState>;
  if (source.busy) return <LoadingState label="Loading…" />;
  return <>
    {source.error && <p className="employee-wall-error" role="alert">{source.error} <button type="button" className="employee-wall-more-link" onClick={() => void source.reload()}>Retry</button></p>}
    {Boolean(source.value) && children}
  </>;
}
