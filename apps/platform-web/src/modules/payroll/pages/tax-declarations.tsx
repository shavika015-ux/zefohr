import { useEffect, useMemo, useState } from "react";
import { Check, FileText, Paperclip, Send, Trash2 } from "lucide-react";
import { ApiError, api, apiResponse, downloadBlob } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";

type TaxSection = { code: string; name: string; description: string | null; annual_limit: string | number | null };
type TaxDocument = { id: string; file_name: string; media_type: string; byte_size: number; created_at: string };
type TaxDeclaration = {
  id: string; financial_year: string; regime: "old" | "new";
  sections: Array<{ code: string; amount: string; note?: string | null }>;
  employee_note: string | null; status: "draft" | "submitted" | "approved" | "needs_changes";
  reviewer_note: string | null; submitted_at: string | null; updated_at: string;
  documents: TaxDocument[];
  employee?: { full_name: string; employee_code: string; work_email: string };
};
type TaxYear = {
  financial_year: string; can_declare: boolean; reason: string | null; can_add_proof: boolean; regime_locked: boolean;
  closes_on: string | null; proof_until: string | null; regime_change_until: string | null;
};
type TaxData = { sections: TaxSection[]; declarations: TaxDeclaration[]; default_regime?: "old" | "new"; ask_rent_proof?: boolean; years?: TaxYear[] };
const dayLabel = (value: string) => new Date(`${value}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

const currentFinancialYear = () => {
  const now = new Date();
  const start = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
};

const statusLabel: Record<TaxDeclaration["status"], string> = {
  draft: "Draft", submitted: "Submitted", approved: "Reviewed", needs_changes: "Changes requested",
};
const amountFormat = (value: string | number | null) => value == null
  ? "No yearly limit"
  : `Limit ₹${new Intl.NumberFormat("en-IN").format(Number(value))}`;

export function TaxDeclarationsPage() {
  const [data, setData] = useState<TaxData | null>(null);
  const [year, setYear] = useState(currentFinancialYear());
  const [regime, setRegime] = useState<"old" | "new">("new");
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [employeeNote, setEmployeeNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [schemaPending, setSchemaPending] = useState(false);

  const load = async () => {
    setLoading(true); setError(""); setSchemaPending(false);
    try {
      const result = await api<TaxData>("/hrms/payroll/my/tax-declarations");
      setData(result);
    } catch (problem) {
      if (problem instanceof ApiError && problem.code === "SELF_SERVICE_SCHEMA_PENDING") setSchemaPending(true);
      else setError(problem instanceof Error ? problem.message : "Could not load your tax declarations.");
    } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const declaration = useMemo(
    () => data?.declarations.find((item) => item.financial_year === year) ?? null,
    [data, year],
  );
  const access = data?.years?.find((item) => item.financial_year === year) ?? null;
  const readOnly = (!!declaration && ["submitted", "approved"].includes(declaration.status)) || access?.can_declare === false;
  const canAddProof = !!declaration && (access ? access.can_add_proof : !readOnly);
  const canRemoveProof = canAddProof && ["draft", "needs_changes"].includes(declaration!.status);
  const years = [...new Set([year, ...(data?.years ?? []).map((item) => item.financial_year)])].sort().reverse();
  const hasAmount = !!data?.sections.some((section) => amounts[section.code]?.trim());
  const deadlines = access ? [access.closes_on && `Declare by ${dayLabel(access.closes_on)}`, access.regime_change_until && `change regime by ${dayLabel(access.regime_change_until)}`,
    access.proof_until && `send proofs by ${dayLabel(access.proof_until)}`].filter(Boolean).join(", ") : "";

  useEffect(() => {
    const sectionAmounts: Record<string, string> = {};
    const sectionNotes: Record<string, string> = {};
    for (const item of declaration?.sections ?? []) {
      sectionAmounts[item.code] = item.amount;
      sectionNotes[item.code] = item.note ?? "";
    }
    setRegime(declaration?.regime ?? data?.default_regime ?? "new");
    setAmounts(sectionAmounts);
    setNotes(sectionNotes);
    setEmployeeNote(declaration?.employee_note ?? "");
    setError("");
  }, [declaration?.id, declaration?.updated_at, year, data?.default_regime]);

  const save = async (submit: boolean) => {
    setBusy(true); setError(""); setNotice("");
    try {
      const sections = (data?.sections ?? [])
        .filter((section) => amounts[section.code]?.trim())
        .map((section) => ({
          code: section.code,
          amount: amounts[section.code]!.trim(),
          note: notes[section.code]?.trim() || null,
        }));
      await api("/hrms/payroll/my/tax-declarations", {
        method: "POST",
        body: JSON.stringify({
          financial_year: year,
          regime,
          sections,
          employee_note: employeeNote.trim() || null,
          submit,
        }),
      });
      setNotice(submit ? "Your declaration was submitted to payroll for review." : "Your draft was saved.");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save your declaration.");
    } finally { setBusy(false); }
  };

  const upload = async (file: File) => {
    if (!declaration) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await apiResponse(`/hrms/payroll/my/tax-declarations/${declaration.id}/documents`, {
        method: "POST",
        headers: { "x-file-name": encodeURIComponent(file.name), "x-file-media-type": file.type },
        body: file,
      });
      setNotice("Supporting document uploaded.");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not upload the document.");
    } finally { setBusy(false); }
  };

  const removeDocument = async (documentId: string) => {
    if (!declaration || !window.confirm("Remove this supporting document?")) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/hrms/payroll/my/tax-declarations/${declaration.id}/documents/${documentId}`, { method: "DELETE" });
      setNotice("Supporting document removed.");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not remove the document.");
    } finally { setBusy(false); }
  };

  const download = async (document: TaxDocument) => {
    if (!declaration) return;
    try {
      const response = await apiResponse(
        `/hrms/payroll/my/tax-declarations/${declaration.id}/documents/${document.id}/content`,
      );
      downloadBlob(await response.blob(), document.file_name);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not download the document.");
    }
  };

  if (schemaPending) return <>
    <PageHeading title="Tax declarations" description="Submit your tax declaration and supporting documents for payroll review." />
    <section className="state-panel"><span className="state-icon"><FileText size={24} /></span><h2>Tax declarations are not enabled yet</h2><p>The workspace schema update must be applied before this page can save declarations.</p></section>
  </>;

  return <>
    <PageHeading title="Tax declarations" description="Submit your tax declaration and supporting documents for payroll review." />
    {error && <p className="error-banner" role="alert">{error}</p>}
    {notice && <p className="success-banner" role="status">{notice}</p>}
    {loading ? <LoadingState label="Loading tax declaration details…" /> : <>
      <section className="panel self-attendance-welcome">
        <div className="module-icon blue"><FileText size={18} /></div>
        <div><strong>Tax declaration details stay private</strong><small>Amounts and section notes are encrypted. Payroll review does not calculate or file taxes.</small></div>
      </section>
      <section className="panel ess-tax-panel">
        <div className="section-heading"><div><h2>Your declaration</h2><p>Use only the sections configured by your payroll team.</p></div>
          <label className="ess-inline-label">Financial year
            <select value={year} onChange={(event) => setYear(event.target.value)} aria-label="Financial year">{years.map((item) => <option key={item}>{item}</option>)}</select>
          </label>
        </div>
        {declaration?.reviewer_note && <p className="error-banner"><strong>Payroll feedback:</strong> {declaration.reviewer_note}</p>}
        {access?.reason && <p className="warning-banner" role="status">{access.reason} Contact payroll if you need a change.</p>}
        {!access?.reason && deadlines && <p className="ess-status">{deadlines}.</p>}
        <form onSubmit={(event) => { event.preventDefault(); void save(false); }}>
          <div className="form-grid">
            <label>Tax regime
              <select value={regime} onChange={(event) => setRegime(event.target.value as "old" | "new")} disabled={readOnly || access?.regime_locked}>
                <option value="new">New regime</option><option value="old">Old regime</option>
              </select>
            </label>
            <p className="ess-status">Status: <strong>{declaration ? statusLabel[declaration.status] : "Not started"}</strong></p>
          </div>
          {access?.regime_locked && !readOnly && <p className="ess-status">The last day to change the regime has passed.</p>}
          {regime === "new" && !readOnly && <p className="ess-status">Most of these deductions do not reduce tax in the new regime, so you can submit without amounts.</p>}
          {!data?.sections.length ? <EmptyState title="No declaration sections are configured">Payroll must activate tax declaration sections before you can add amounts.</EmptyState> :
            <div className="ess-tax-sections">
              {data.sections.map((section) => <section className="ess-tax-section" key={section.code}>
                <div><h3>{section.name}</h3><p>{section.description || "Enter the amount you are declaring for this section."}</p><small>{amountFormat(section.annual_limit)}</small>
                  {section.annual_limit != null && Number(amounts[section.code]) > Number(section.annual_limit) && <small role="status">Only ₹{new Intl.NumberFormat("en-IN").format(Number(section.annual_limit))} of this can count.</small>}
                  {data.ask_rent_proof && section.code === "hra_rent" && <small>Attach the rent receipts. If the rent is above ₹1 lakh a year, attach the landlord's PAN and say how you are related.</small>}</div>
                <label>Amount (₹)
                  <input type="number" min="0" step="0.01" inputMode="decimal" value={amounts[section.code] ?? ""}
                    onChange={(event) => setAmounts((current) => ({ ...current, [section.code]: event.target.value }))}
                    disabled={readOnly} placeholder="0.00" />
                </label>
                <label>Note (optional)
                  <input value={notes[section.code] ?? ""} maxLength={500}
                    onChange={(event) => setNotes((current) => ({ ...current, [section.code]: event.target.value }))}
                    disabled={readOnly} placeholder="Add a short explanation" />
                </label>
              </section>)}
            </div>}
          <label className="ess-note-field">Note for payroll (optional)
            <textarea value={employeeNote} maxLength={1000} rows={3} disabled={readOnly}
              onChange={(event) => setEmployeeNote(event.target.value)} />
          </label>
          {!readOnly && <div className="button-row">
            <button className="secondary-button" type="submit" disabled={busy}><Check size={15} />Save draft</button>
            <button className="primary-button" type="button" disabled={busy || (regime === "old" && !hasAmount)}
              onClick={(event) => {
                const form = (event.currentTarget as HTMLButtonElement).form;
                if (form?.reportValidity()) void save(true);
              }}><Send size={15} />Submit to payroll</button>
          </div>}
        </form>
      </section>

      <section className="panel ess-tax-docs">
        <div className="section-heading"><div><h2>Supporting documents</h2><p>Attach your proofs any time until the last day. New proofs on a reviewed declaration go back to payroll.</p></div><Paperclip size={17} /></div>
        {canAddProof && <label className="secondary-button ess-upload">
          <Paperclip size={15} /> Add file
          <input type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" disabled={busy}
            onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) void upload(file); event.currentTarget.value = ""; }} />
        </label>}
        {!declaration?.documents.length ? <EmptyState title="No supporting documents yet">{declaration ? canAddProof ? "Add your first file." : "Files can no longer be added." : "Save a draft before attaching files."}</EmptyState> :
          <ul className="ess-document-list">{declaration.documents.map((document) => <li key={document.id}>
            <button type="button" className="text-button" onClick={() => void download(document)}>{document.file_name}</button>
            <span>{Math.ceil(document.byte_size / 1024)} KB</span>
            {canRemoveProof && <button type="button" className="icon-button" aria-label={`Remove ${document.file_name}`} onClick={() => void removeDocument(document.id)}><Trash2 size={15} /></button>}
          </li>)}</ul>}
      </section>

      {data?.declarations.length ? <section className="panel">
        <div className="section-heading"><div><h2>Previous submissions</h2><p>Choose another financial year to review its status.</p></div></div>
        <div className="ess-year-list">{data.declarations.map((item) => <button type="button" key={item.id} className={item.financial_year === year ? "active" : ""}
          onClick={() => setYear(item.financial_year)}>{item.financial_year}<span>{statusLabel[item.status]}</span></button>)}</div>
      </section> : null}
    </>}
  </>;
}

export function TaxDeclarationReviewPage() {
  const [items, setItems] = useState<TaxDeclaration[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [notes, setNotes] = useState<Record<string, string>>({});

  const load = async () => {
    setLoading(true); setError("");
    try {
      const result = await api<{items:TaxDeclaration[]}>("/hrms/payroll/tax-declarations/review");
      setItems(result.items);
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Could not load declarations for review."); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const decide = async (item: TaxDeclaration, status: "approved" | "needs_changes") => {
    setBusy(item.id); setError(""); setNotice("");
    try {
      await api(`/hrms/payroll/tax-declarations/${item.id}/review`, {
        method:"PATCH",
        body:JSON.stringify({status,reviewer_note:notes[item.id]?.trim()||null}),
      });
      setNotice(status === "approved" ? "Declaration marked reviewed." : "Declaration returned for changes.");
      await load();
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Could not review this declaration."); }
    finally { setBusy(""); }
  };

  const download = async (item: TaxDeclaration, document: TaxDocument) => {
    try {
      const response = await apiResponse(
        `/hrms/payroll/tax-declarations/${item.id}/documents/${document.id}/content`,
      );
      downloadBlob(await response.blob(),document.file_name);
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Could not download the document."); }
  };

  return <>
    <PageHeading title="Tax declaration review" description="Review employee submissions and return them with clear feedback." />
    {error && <p className="error-banner" role="alert">{error}</p>}
    {notice && <p className="success-banner" role="status">{notice}</p>}
    {loading ? <LoadingState label="Loading declarations…" /> : !items.length
      ? <section className="panel"><EmptyState title="Nothing is waiting for review">New employee submissions will appear here.</EmptyState></section>
      : <div className="ess-review-list">{items.map((item) => <section className="panel ess-review-card" key={item.id}>
        <div className="section-heading"><div><h2>{item.employee?.full_name}</h2><p>{item.employee?.employee_code} · {item.financial_year} · {item.regime === "old" ? "Old" : "New"} regime</p></div><span className="hr-status pending">Submitted</span></div>
        <div className="ess-review-sections">{item.sections.map((section) => <div key={section.code}><strong>{section.code.replaceAll("_"," ")}</strong><span>₹{new Intl.NumberFormat("en-IN").format(Number(section.amount))}</span>{section.note && <small>{section.note}</small>}</div>)}</div>
        {item.employee_note && <p className="ess-review-note"><strong>Employee note:</strong> {item.employee_note}</p>}
        <div className="ess-document-list">{item.documents.map((document) => <button className="text-button" type="button" key={document.id} onClick={() => void download(item,document)}>{document.file_name}</button>)}</div>
        <label>Review feedback
          <textarea rows={2} maxLength={1000} value={notes[item.id] ?? ""}
            onChange={(event) => setNotes((current) => ({...current,[item.id]:event.target.value}))}
            placeholder="Optional feedback for the employee" />
        </label>
        <div className="button-row">
          <button className="secondary-button" disabled={busy === item.id} onClick={() => void decide(item,"needs_changes")}>Return for changes</button>
          <button className="primary-button" disabled={busy === item.id} onClick={() => void decide(item,"approved")}><Check size={15} />Mark reviewed</button>
        </div>
      </section>)}</div>}
  </>;
}
