import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import { AlertCircle, ArrowLeft, Check, CheckCircle2, Download, FileSpreadsheet, FileUp, Info, LockKeyhole, RotateCw, ShieldCheck, X } from "lucide-react";
import { Link } from "wouter";
import { PageHeading } from "../../../components/workspace-layout";
import { api, apiResponse, downloadBlob } from "../../../lib/api";
import "./employee-import.css";

type Requirement = "Required" | "Optional" | "Conditional";
type ImportField = {
  field: string;
  label: string;
  requirement: Requirement;
  notes: string;
  sensitive?: boolean;
};
type ImportSheet = {
  name: string;
  label: string;
  repeatable: boolean;
  fields: ImportField[];
};
type ImportMetadata = {
  title: string;
  sheets: ImportSheet[];
  max_file_bytes: number;
  max_rows: number;
  format: "xlsx" | string;
};
type PreviewRow = {
  row: number;
  employee_code: string;
  full_name: string;
  errors: string[];
  warnings: string[];
};
type PreviewSheet = { name: string; label: string; total: number; valid: number };
type ImportPreview = {
  digest: string;
  total: number;
  valid: number | boolean;
  invitation_count: number;
  sheets: PreviewSheet[];
  rows: PreviewRow[];
};
type ResultRow = {
  row: number;
  employee_code: string;
  status: "created" | "partial" | "failed";
  message?: string;
  errors?: string[];
};
type ImportResult = {
  imported: number;
  partial: number;
  failed: number;
  invited: number;
  rows: ResultRow[];
};

const endpoint = "/hrms/core/imports/employees";
const spreadsheetType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const problemText = (problem: unknown, fallback: string) =>
  problem instanceof Error ? problem.message : fallback;
const sizeLabel = (bytes: number) => {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes % (1024 * 1024) ? 1 : 0)} MB`;
  return `${Math.ceil(bytes / 1024)} KB`;
};

export function EmployeeImportPage() {
  const [metadata, setMetadata] = useState<ImportMetadata | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingError, setLoadingError] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loadVersion, setLoadVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadingError("");
    api<ImportMetadata>(`${endpoint}/fields`, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setMetadata(data);
      })
      .catch((problem: unknown) => {
        if (!controller.signal.aborted) setLoadingError(problemText(problem, "Import field details could not be loaded."));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [loadVersion]);

  const validRows = useMemo(
    () => preview?.rows.filter((row) => row.errors.length === 0).length ?? 0,
    [preview],
  );
  const sheetResults = useMemo(() => new Map(result?.rows.map((row) => [row.row, row]) ?? []), [result]);
  const validCount = preview
    ? typeof preview.valid === "number" ? preview.valid : validRows
    : 0;
  const issueCount = preview ? Math.max(0, preview.total - validCount) : 0;

  const downloadTemplate = async () => {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const response = await apiResponse(`${endpoint}/template?format=xlsx`);
      downloadBlob(await response.blob(), "employees-template.xlsx");
      setNotice("Employee template downloaded.");
    } catch (problem) {
      setError(problemText(problem, "The employee template could not be downloaded."));
    } finally {
      setBusy(false);
    }
  };

  const headersFor = (selected: File, digest?: string) => ({
    "Content-Type": spreadsheetType,
    "X-File-Name": encodeURIComponent(selected.name),
    ...(digest ? { "X-Import-Digest": digest } : {}),
  });

  const chooseFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = "";
    setError("");
    setNotice("");
    setFile(null);
    setPreview(null);
    setResult(null);
    if (!selected || !metadata) return;
    if (!/\.xlsx$/i.test(selected.name)) {
      setError("Choose an Excel .xlsx workbook. Other file formats are not supported.");
      return;
    }
    if (selected.size < 1 || selected.size > metadata.max_file_bytes) {
      setError(`Choose a file no larger than ${sizeLabel(metadata.max_file_bytes)}.`);
      return;
    }
    setBusy(true);
    try {
      const checked = await api<ImportPreview>(`${endpoint}/preview`, {
        method: "POST",
        body: selected,
        headers: headersFor(selected),
      });
      setFile(selected);
      setPreview(checked);
      setNotice("Workbook checked. Review row validation before importing.");
    } catch (problem) {
      setError(problemText(problem, "The workbook could not be checked. Use the template and try again."));
    } finally {
      setBusy(false);
    }
  };

  const commit = async () => {
    if (!file || !preview?.digest || validCount < 1 || issueCount > 0 || result) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const completed = await api<ImportResult>(`${endpoint}/commit`, {
        method: "POST",
        body: file,
        headers: headersFor(file, preview.digest),
      });
      setResult(completed);
      setNotice(`${completed.imported} created, ${completed.partial} partially added, ${completed.failed} failed${completed.invited ? `, ${completed.invited} setup invitations sent` : ""}.`);
    } catch (problem) {
      setError(problemText(problem, "The employee import could not be completed."));
    } finally {
      setBusy(false);
    }
  };

  const clearFile = () => {
    setFile(null);
    setPreview(null);
    setResult(null);
    setError("");
    setNotice("");
  };

  return (
    <div className="employee-import">
      <PageHeading
        title="Import employees"
        description="Add employee records from a structured workbook, with validation before any records are created."
        action={<Link href="/employees" className="secondary-button"><ArrowLeft size={15} />Back to employees</Link>}
      />

      <div className="ei-intro">
        <strong>Employee records only.</strong> Use the workbook to add onboarding profile information in structured sheets.
        Employee photos and supporting documents are uploaded manually from each employee profile.
      </div>

      {(loadingError || error) && (
        <div className="ei-banner error" role="alert">
          <AlertCircle size={15} />
          <span>{loadingError || error}</span>
          {loadingError && <button className="secondary-button ei-retry" onClick={() => setLoadVersion((value) => value + 1)}><RotateCw size={13} />Retry</button>}
        </div>
      )}
      {notice && !error && <div className="ei-banner success" role="status"><CheckCircle2 size={15} /><span>{notice}</span></div>}

      {loading ? (
        <div className="ei-loading" aria-label="Loading employee import fields">
          <div className="ei-skeleton" />
          <div className="ei-skeleton" />
          <div className="ei-skeleton" />
        </div>
      ) : metadata ? (
        <div className="ei-layout">
          <main className="ei-main">
            <section className="ei-panel">
              <div className="ei-panel-heading">
                <div className="ei-title-row"><span className="ei-step">01</span><div><h2>Get the workbook</h2><p>Keep the sheet names and column headers exactly as provided.</p></div></div>
              </div>
              <div className="ei-template-row">
                <div className="ei-template-copy">
                  <span className="ei-icon-tile"><FileSpreadsheet size={18} /></span>
                  <div><h2>Employee import template</h2><p>One Excel workbook for basic details and the rest of the onboarding profile.</p></div>
                </div>
                <button className="secondary-button" type="button" disabled={busy} onClick={() => void downloadTemplate()}><Download size={14} />Download .xlsx</button>
              </div>
              <div className="ei-inline-note"><Info size={13} /><span>Maximum {sizeLabel(metadata.max_file_bytes)} per workbook and {metadata.max_rows.toLocaleString()} employee rows.</span></div>
            </section>

            <section className="ei-panel">
              <div className="ei-panel-heading">
                <div className="ei-title-row"><span className="ei-step">02</span><div><h2>Choose workbook</h2><p>Upload a completed Excel workbook to validate each employee row.</p></div></div>
              </div>
              <div className={`ei-file-drop ${file ? "is-selected" : ""}`}>
                <span className="ei-file-icon">{file ? <Check size={18} /> : <FileUp size={18} />}</span>
                <div className="ei-file-info">
                  <strong>{file?.name ?? "No workbook selected"}</strong>
                  <small>{file ? `${sizeLabel(file.size)} · Ready for review` : `Excel workbook only · .xlsx · Up to ${sizeLabel(metadata.max_file_bytes)}`}</small>
                </div>
                <label className="primary-button ei-file-button">
                  <FileUp size={14} />{busy ? "Checking…" : file ? "Choose another" : "Choose workbook"}
                  <input aria-label="Choose employee import workbook" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy} onChange={(event) => void chooseFile(event)} />
                </label>
              </div>
              <div className="ei-inline-note"><LockKeyhole size={13} /><span>Preview shows employee ID and full name only. Sensitive values are not echoed in the preview.</span></div>
              {preview && (
                <div className="ei-preview">
                  <div className="ei-preview-heading">
                    <div><h3>Workbook validation</h3><p>Review the checks and row-level feedback below.</p></div>
                    <button className="secondary-button" type="button" disabled={busy} onClick={clearFile}><X size={13} />Clear workbook</button>
                  </div>
                  <div className="ei-metrics" aria-label="Workbook validation summary">
                    <span className="ei-metric"><FileSpreadsheet size={12} />{preview.total} employee rows</span>
                    <span className="ei-metric good"><CheckCircle2 size={12} />{validCount} valid</span>
                    {issueCount > 0 && <span className="ei-metric warn"><AlertCircle size={12} />{issueCount} need attention</span>}
                    {result && <span className="ei-metric good"><Check size={12} />Import complete</span>}
                  </div>
                  {preview.sheets.length > 0 && <div className="ei-sheet-metrics">{preview.sheets.map((sheet) => <span key={sheet.name}><b>{sheet.label}</b> {sheet.valid} of {sheet.total} valid</span>)}</div>}
                  {preview.invitation_count > 0 && (
                    <div className="ei-banner info ei-invitation-notice" role="note">
                      <Info size={14} />
                      <span>After every row passes validation, selecting Import will send password setup invitations to {preview.invitation_count} employee{preview.invitation_count === 1 ? "" : "s"} marked on the Owner access sheet. No invitation is sent before that confirmation.</span>
                    </div>
                  )}
                  {preview.rows.length > 0 ? (
                    <div className="ei-preview-table-wrap">
                      <table className="ei-preview-table">
                        <thead><tr><th>Workbook row</th><th>Employee ID</th><th>Employee name</th><th>Validation and import result</th></tr></thead>
                        <tbody>{preview.rows.map((row) => {
                          const saved = sheetResults.get(row.row);
                          const status = saved?.status;
                          const rowErrors = saved?.errors?.length ? saved.errors : row.errors;
                          const outcome = status === "created" ? "Created" : status === "partial" ? "Partially added" : status === "failed" ? "Failed" : row.errors.length ? "Needs attention" : "Ready";
                          const tone = status === "failed" || (!status && row.errors.length) ? "error" : status === "partial" ? "partial" : "";
                          const messages = status ? [...(rowErrors ?? []), ...(saved?.message ? [saved.message] : [])] : [...row.errors, ...row.warnings];
                          return <tr key={row.row}>
                            <td>{row.row}</td>
                            <td>{row.employee_code || "—"}</td>
                            <td>{row.full_name || "—"}</td>
                            <td>
                              <span className={`ei-row-state ${tone}`}>
                                {tone === "error" ? <AlertCircle size={12} /> : status === "created" || (!status && !row.errors.length) ? <CheckCircle2 size={12} /> : <Info size={12} />}
                                {outcome}
                              </span>
                              {messages.length > 0 && <div className="ei-row-messages">{messages.map((message, index) => <span className={status ? "ei-result-detail" : ""} key={`${row.row}-${index}`}>{message}</span>)}</div>}
                            </td>
                          </tr>;
                        })}</tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="ei-empty-state"><span><Info size={17} /></span><strong>No employee rows were returned</strong><p>Review the workbook sheets and try again with the provided template.</p></div>
                  )}
                  <div className="ei-preview-footer">
                    <p>
                      Photos and documents remain manual uploads in the employee profile. Import results are shown for each workbook row.
                      {preview.invitation_count > 0 && " Selecting Import also confirms sending the listed setup invitations."}
                    </p>
                    <button className="primary-button" type="button" disabled={busy || validCount < 1 || issueCount > 0 || Boolean(result)} onClick={() => void commit()}>
                      {busy ? "Importing…" : result ? "Import complete" : `Import ${validCount} ${validCount === 1 ? "employee" : "employees"}${preview.invitation_count ? ` and send ${preview.invitation_count} invitations` : ""}`}
                    </button>
                  </div>
                </div>
              )}
            </section>

            <section className="ei-panel">
              <div className="ei-panel-heading">
                <div className="ei-title-row"><span className="ei-step">03</span><div><h2>Profile fields in this workbook</h2><p>Field names and requirements follow the Add Employee profile, grouped by workbook sheet.</p></div></div>
              </div>
              {metadata.sheets.length ? (
                <div className="ei-sheet-list">
                  {metadata.sheets.map((sheet, index) => (
                    <details className="ei-sheet" key={sheet.name} open={index === 0}>
                      <summary>
                        <span className="ei-sheet-summary-main"><FileSpreadsheet size={14} /><span className="ei-sheet-name"><strong>{sheet.label}</strong><code>{sheet.name}</code></span></span>
                        <span className="ei-sheet-count">{sheet.fields.length} fields{sheet.repeatable ? " · repeatable rows" : ""}</span>
                      </summary>
                      <div className="ei-sheet-body">
                        <table className="ei-field-table">
                          <thead><tr><th>Field</th><th>Workbook column</th><th>Requirement</th><th>Notes</th></tr></thead>
                          <tbody>{sheet.fields.map((field) => <tr key={`${sheet.name}-${field.field}`}>
                            <td>{field.label}{field.sensitive && <span className="ei-sensitive"><LockKeyhole size={10} />Sensitive</span>}</td>
                            <td><code>{field.field}</code></td>
                            <td><span className={`ei-requirement ${field.requirement === "Required" ? "is-required" : field.requirement === "Conditional" ? "is-conditional" : ""}`}>{field.requirement}</span></td>
                            <td>{field.notes || "—"}</td>
                          </tr>)}</tbody>
                        </table>
                      </div>
                    </details>
                  ))}
                </div>
              ) : <div className="ei-empty-state"><span><Info size={17} /></span><strong>Field guide unavailable</strong><p>Download the workbook template to review the current columns.</p></div>}
            </section>
          </main>

          <aside className="ei-side" aria-label="Import guidance">
            <section className="ei-side-card ei-steps-card">
              <h3>Import, in three steps</h3>
              <div className="ei-steps">
                <div className="ei-step-item"><span className="ei-step-index">1</span><div><strong>Download the template</strong><p>Keep sheet names and field headers unchanged.</p></div></div>
                <div className="ei-step-item"><span className="ei-step-index">2</span><div><strong>Fill in employee details</strong><p>Use the field guide for required and conditional information.</p></div></div>
                <div className="ei-step-item"><span className="ei-step-index">3</span><div><strong>Preview, then import</strong><p>Resolve validation issues before creating employee records.</p></div></div>
              </div>
            </section>
            <section className="ei-side-card ei-privacy-card">
              <h3><ShieldCheck size={14} />Sensitive employee data</h3>
              <p>Handle the workbook securely. Sensitive values are deliberately excluded from the preview. Employee photos and documents must be uploaded manually after import.</p>
            </section>
          </aside>
        </div>
      ) : null}
    </div>
  );
}
