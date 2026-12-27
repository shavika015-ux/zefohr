import { useState } from "react";
import { api } from "../lib/api";
import { InlineForm, type FormField } from "./my-inline-form";
import { useLoaded, type MyEmployee } from "./my-profile-data";
import { Status, whenLabel } from "./my-profile-ui";

type Kind = "bank" | "pan" | "address";
type Change = { id: string; kind: Kind; status: "pending" | "approved" | "rejected" | "withdrawn"; summary: string; comment: string | null; created_at: string };
type Changes = { open: boolean; saved: { bank: string | null; pan: string | null }; items: Change[] };
const names: Record<Kind, string> = { bank: "Bank account", pan: "PAN", address: "Address" };
const PATH = "/hrms/profile-changes/my";

function fieldsFor(kind: Kind, person: MyEmployee | undefined): FormField[] {
  if (kind === "pan") return [{ name: "pan", label: "PAN", required: true, maxLength: 10, hint: "10 characters, such as ABCDE1234F" }];
  if (kind === "bank") return [
    { name: "account_holder", label: "Account holder name", value: person?.full_name ?? "", required: true, maxLength: 160 },
    { name: "bank_name", label: "Bank name", required: true, maxLength: 120 },
    { name: "account_number", label: "Account number", required: true, maxLength: 18, pattern: "[0-9]{6,18}", hint: "Digits only" },
    { name: "confirm", label: "Account number again", required: true, maxLength: 18 },
    { name: "ifsc", label: "IFSC", required: true, maxLength: 11, hint: "11 characters, such as HDFC0001234" },
    { name: "branch", label: "Branch (optional)", maxLength: 120 },
  ];
  return [
    { name: "applies_to", label: "Use this as", type: "select", value: "current", options: [["current", "Current address"], ["permanent", "Permanent address"], ["both", "Current and permanent address"]] },
    { name: "address", label: "House, street and area", value: person?.current_address ?? "", required: true, maxLength: 500 },
    { name: "city", label: "City", value: person?.current_city ?? "", required: true, maxLength: 120 },
    { name: "state", label: "State", value: person?.current_state ?? "", required: true, maxLength: 120 },
    { name: "postal_code", label: "PIN code", value: person?.current_postal_code ?? "", required: true, maxLength: 20 },
    { name: "country_code", label: "Country code", value: person?.current_country_code?.trim() || "IN", required: true, maxLength: 2, hint: "IN for India" },
  ];
}

/** Bank, PAN and address changes that HR approves before the record changes. */
export function MyProfileChanges({ person, off }: { person: MyEmployee | undefined; off: string }) {
  const changes = useLoaded<Changes>(PATH, off);
  const [editing, setEditing] = useState<Kind | "">("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const data = changes.value;
  const waiting = (kind: Kind) => data?.items.some((item) => item.kind === kind && item.status === "pending");
  const send = async (kind: Kind, { confirm, ...values }: Record<string, string>) => {
    if (kind === "bank" && values.account_number.trim() !== confirm.trim()) throw new Error("The two account numbers do not match.");
    await api(PATH, { method: "POST", body: JSON.stringify({ kind, values }) });
    setNotice(`Your ${names[kind]} change was sent to HR. Your record stays the same until it is approved.`);
    await changes.reload();
  };
  const withdraw = async (item: Change) => {
    setBusy(true); setError(""); setNotice("");
    try { await api(`${PATH}/${item.id}`, { method: "DELETE" }); setNotice("Request withdrawn."); }
    catch (problem) { setError(problem instanceof Error ? problem.message : "Could not withdraw this request."); }
    finally { await changes.reload(); setBusy(false); }
  };
  const recorded: Record<Kind, string> = { bank: data?.saved.bank ?? "Not recorded", pan: data?.saved.pan ?? "Not recorded", address: person?.current_city ? [person.current_city, person.current_state].filter(Boolean).join(", ") : "Not recorded" };

  return <section className="employee-wall-card my-card my-section" aria-label="Bank, PAN and address"><div className="my-section-title"><h2>Bank, PAN and address</h2></div>
    {notice && <p className="my-note is-success" role="status">{notice}</p>}
    {(error || changes.error) && <p className="employee-wall-error" role="alert">{error || changes.error}</p>}
    {off ? <p className="my-blank">{off}</p> : changes.busy ? <p className="my-blank">Loading…</p> : data && <>
      <p className="my-blank">{data.open ? "HR checks each change before your record is updated." : "Your company does not take these changes here. Contact HR."}</p>
      <ul className="my-changes">{(Object.keys(names) as Kind[]).map((kind) => <li key={kind}>
        <div><strong>{names[kind]}</strong><small>{recorded[kind]}</small></div>
        {data.open && editing !== kind && (waiting(kind) ? <Status value="pending" label="Waiting for HR" />
          : <button type="button" className="my-button" aria-label={`Change ${names[kind]}`} onClick={() => { setEditing(kind); setNotice(""); setError(""); }}>Change</button>)}
        {data.open && editing === kind && <InlineForm label={`${names[kind]} change`} submit="Send to HR" fields={fieldsFor(kind, person)} onClose={() => setEditing("")} onSubmit={(values) => send(kind, values)} />}
      </li>)}</ul>
      {data.items.length > 0 && <><h3 className="my-changes-head">Your requests</h3><ul className="my-changes">{data.items.map((item) => <li key={item.id}>
        <div><strong>{item.summary}</strong><small>Sent {whenLabel(item.created_at)}{item.comment ? ` · HR: ${item.comment}` : ""}</small></div>
        <Status value={item.status} />
        {item.status === "pending" && <button type="button" className="my-button" disabled={busy} aria-label={`Withdraw ${item.summary}`} onClick={() => void withdraw(item)}>Withdraw</button>}
      </li>)}</ul></>}
    </>}
  </section>;
}
