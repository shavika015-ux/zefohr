import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { COMPANY_UPDATED_EVENT } from "../../../components/setup-progress";

/** Lets the header refresh setup progress after a record changes. */
export const notifySetupChanged = () => window.dispatchEvent(new Event(COMPANY_UPDATED_EVENT));

/** True when the form was submitted with the "Submit and new" button. */
export const wantsAnother = (event: { nativeEvent: Event }) =>
  (event.nativeEvent as SubmitEvent).submitter?.dataset.again === "true";

export function AccountDialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} className="al-dialog" aria-label={title} onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header><h2>{title}</h2><button type="button" aria-label="Close" onClick={onClose}><X size={16} /></button></header>
      {children}
    </dialog>
  );
}

export function DialogActions({ busy, editing, onCancel }: { busy: boolean; editing: boolean; onCancel: () => void }) {
  return (
    <footer>
      <button type="submit" className="al-button is-primary" disabled={busy}>Submit</button>
      {!editing && <button type="submit" data-again="true" className="al-button is-primary" disabled={busy}>Submit and new</button>}
      <button type="button" className="al-button" onClick={onCancel}>Cancel</button>
    </footer>
  );
}

export function ListHead({ count, more, showArchived, onArchived, children }: {
  count: number | null; more: boolean; showArchived: boolean; onArchived: (value: boolean) => void; children: ReactNode;
}) {
  return (
    <div className="al-head">
      <span>Total count: <strong>{count === null ? "—" : `${count}${more ? "+" : ""}`}</strong></span>
      <label><input type="checkbox" checked={showArchived} onChange={(event) => onArchived(event.target.checked)} />Show archived</label>
      <div>{children}</div>
    </div>
  );
}
