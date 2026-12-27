import { useState, type FormEvent } from "react";
import { messageOf } from "../modules/core/pages/employee-wall-parts";

export type FormField = {
  name: string; label: string; value?: string; type?: "text" | "email" | "date" | "number" | "textarea" | "select";
  options?: Array<[string, string]>; required?: boolean; max?: number | string; min?: number; step?: number; maxLength?: number; pattern?: string; hint?: string;
};

/** A short form that opens inside a card. A failed save keeps what was typed. */
export function InlineForm({ label, fields, submit, onSubmit, onClose }: {
  label: string; fields: FormField[]; submit: string; onSubmit: (values: Record<string, string>) => Promise<unknown>; onClose: () => void;
}) {
  const [values, setValues] = useState(() => Object.fromEntries(fields.map((field) => [field.name, field.value ?? ""])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError("");
    try { await onSubmit(values); onClose(); }
    catch (problem) { setError(messageOf(problem, "Could not save this.")); setBusy(false); }
  };
  return <form className="my-upload" aria-label={label} onSubmit={(event) => void save(event)}>
    {fields.map(({ name, label: text, type = "text", options, hint, value: _initial, ...rest }) => {
      const input = { ...rest, value: values[name], onChange: (event: { target: { value: string } }) => setValues({ ...values, [name]: event.target.value }) };
      return <label key={name} className={`profile-field${type === "textarea" ? " is-wide" : ""}`}>{text}
        {type === "textarea" ? <textarea rows={4} required={input.required} maxLength={input.maxLength} value={input.value} onChange={input.onChange} />
          : type === "select" ? <select required={input.required} value={input.value} onChange={input.onChange}>{options?.map(([id, option]) => <option key={id} value={id}>{option}</option>)}</select>
            : <input type={type} {...input} />}
        {hint && <small>{hint}</small>}</label>;
    })}
    <div className="profile-form-actions"><button type="submit" className="my-button is-primary" disabled={busy}>{busy ? "Saving…" : submit}</button>
      <button type="button" className="my-button" disabled={busy} onClick={onClose}>Cancel</button></div>
    {error && <p className="employee-wall-error" role="alert">{error}</p>}
  </form>;
}
