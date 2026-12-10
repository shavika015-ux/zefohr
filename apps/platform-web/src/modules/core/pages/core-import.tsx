import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import { ArrowLeft, Check, Download, FileSpreadsheet, UploadCloud, X } from "lucide-react";
import { Link } from "wouter";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";
import { api, apiResponse, downloadBlob } from "../../../lib/api";
import "./core-import.css";

export type CoreImportKind = "departments" | "designations" | "locations" | "employees";
type Field = { field: string; label: string; requirement: "Required" | "Optional" | "Conditional"; notes: string };
type Metadata = { title: string; fields: Field[]; max_file_bytes: number; max_rows: number };
type PreviewRow = { row: number; payload: Record<string, unknown> | null; errors: string[]; status?: "created" | "failed"; message?: string };
type Preview = { digest: string; total: number; valid: boolean; rows: PreviewRow[] };
type Commit = { imported: number; rows: { row: number; status: "created" | "failed"; message?: string }[] };

const configs: Record<CoreImportKind, { path: string; title: string; singular: string; plural: string; back: string; description: string; privacy?: string }> = {
  departments: { path: "imports/masters/departments", title: "Import departments", singular: "department", plural: "departments", back: "/departments", description: "Upload new departments after previewing their required and optional fields." },
  designations: { path: "imports/masters/designations", title: "Import designations", singular: "designation", plural: "designations", back: "/designations", description: "Upload new designations after previewing their required and optional fields." },
  locations: { path: "imports/masters/locations", title: "Import work locations", singular: "work location", plural: "work locations", back: "/locations", description: "Upload new work locations after previewing their required and optional fields." },
  employees: { path: "imports/employees", title: "Import employees", singular: "employee", plural: "employees", back: "/employees", description: "Preview and validate employee rows before creating records.", privacy: "This import excludes salary, bank details, PAN, Aadhaar, and other government identifiers. A pending login is created for each employee; the import does not send setup emails." },
};

function formatError(problem: unknown, fallback: string) {
  return problem instanceof Error ? problem.message : fallback;
}

export function CoreImportPage({ kind }: { kind: CoreImportKind }) {
  const config = configs[kind];
  const [metadata, setMetadata] = useState<Metadata | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [result, setResult] = useState<Commit | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api<Metadata>(`/hrms/core/${config.path}/fields`)
      .then(value => { if (active) setMetadata(value); })
      .catch(problem => { if (active) setError(formatError(problem, "Could not load import field details.")); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [config.path]);

  const validRows = useMemo(() => preview?.rows.filter(row => row.payload && !row.errors.length).length ?? 0, [preview]);
  const failedRows = result?.rows.filter(row => row.status === "failed").length ?? 0;

  const downloadTemplate = async (format: "csv" | "xlsx") => {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await apiResponse(`/hrms/core/${config.path}/template?format=${format}`);
      const filename = `${kind}-template.${format}`;
      downloadBlob(await response.blob(), filename);
    } catch (problem) {
      setError(formatError(problem, "Could not download the template."));
    } finally {
      setBusy(false);
    }
  };

  const requestHeaders = (selected: File, digest?: string) => ({
    "Content-Type": selected.name.toLowerCase().endsWith(".csv")
      ? "text/csv"
      : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "X-File-Name": encodeURIComponent(selected.name),
    ...(digest ? { "X-Import-Digest": digest } : {}),
  });

  const chooseFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = "";
    setError(""); setNotice(""); setFile(null); setPreview(null); setResult(null);
    if (!selected || !metadata) return;
    if (!/\.(csv|xlsx)$/i.test(selected.name)) {
      setError("Choose a CSV or Excel .xlsx file. Older .xls files are not supported.");
      return;
    }
    if (selected.size < 1 || selected.size > metadata.max_file_bytes) {
      setError(`Choose a file no larger than ${Math.floor(metadata.max_file_bytes / 1024 / 1024)} MB.`);
      return;
    }
    setBusy(true);
    try {
      const next = await api<Preview>(`/hrms/core/${config.path}/preview`, {
        method: "POST",
        body: selected,
        headers: requestHeaders(selected),
      });
      setFile(selected); setPreview(next);
    } catch (problem) {
      setError(formatError(problem, "Could not read this file. Check the template headers and try again."));
    } finally {
      setBusy(false);
    }
  };

  const importRows = async () => {
    if (!file || !preview?.digest || !preview.valid || !validRows) return;
    setBusy(true); setError(""); setNotice(""); setResult(null);
    try {
      const completed = await api<Commit>(`/hrms/core/${config.path}/commit`, {
        method: "POST",
        body: file,
        headers: requestHeaders(file, preview.digest),
      });
      setResult(completed);
      setNotice(`${completed.imported} ${completed.imported === 1 ? config.singular : config.plural} imported${completed.rows.length - completed.imported ? `; ${completed.rows.length - completed.imported} need attention` : ""}.`);
    } catch (problem) {
      setError(formatError(problem, "The import could not be completed."));
    } finally {
      setBusy(false);
    }
  };

  const clear = () => { setFile(null); setPreview(null); setResult(null); setError(""); setNotice(""); };
  const resultByRow = new Map(result?.rows.map(row => [row.row, row]) ?? []);
  const displayFields = metadata?.fields.filter(field => field.requirement === "Required").slice(0, 2) ?? [];

  return <>
    <PageHeading title={config.title} description={config.description} action={<Link href={config.back} className="secondary-button"><ArrowLeft size={15}/>Back to {metadata?.title ?? kind}</Link>} />
    {config.privacy && <p className="core-import-privacy"><strong>Employee data only.</strong> {config.privacy}</p>}
    {error && <p className="error-banner" role="alert">{error}</p>}
    {notice && <p className="success-banner" role="status">{notice}</p>}
    {loading ? <LoadingState label="Loading import fields…"/> : metadata ? <>
      <section className="panel core-import-template">
        <div><h2>Download a template</h2><p>Use the exact column names and review the required-field guide before filling it out.</p></div>
        <div className="core-import-template-actions">
          <button className="secondary-button" disabled={busy} onClick={() => void downloadTemplate("csv")}><Download size={14}/>CSV template</button>
          <button className="secondary-button" disabled={busy} onClick={() => void downloadTemplate("xlsx")}><FileSpreadsheet size={14}/>Excel template</button>
        </div>
      </section>
      <section className="panel core-import-fields">
        <div className="section-heading"><div><h2>Import fields</h2><p>Rows are limited to {metadata.max_rows}; blank optional cells are left unset.</p></div></div>
        <div className="table-scroll"><table className="hr-table"><thead><tr><th>Column</th><th>Field</th><th>Requirement</th><th>Details</th></tr></thead><tbody>
          {metadata.fields.map(field => <tr key={field.field}><td><code>{field.field}</code></td><td>{field.label}</td><td>{field.requirement}</td><td>{field.notes}</td></tr>)}
        </tbody></table></div>
      </section>
      <section className="panel core-import-picker">
        <div className="upload-mark"><UploadCloud size={20}/></div>
        <div><h2>Select a CSV or Excel file</h2><p>Maximum {Math.floor(metadata.max_file_bytes / 1024 / 1024)} MB. Excel imports must use .xlsx; .xls is not supported.</p></div>
        <label className="primary-button upload-file-button"><FileSpreadsheet size={15}/>{busy ? "Working…" : "Choose file"}<input aria-label={`Select ${kind} import file`} type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy} onChange={event => void chooseFile(event)}/></label>
      </section>
      {!preview && !error && <section className="panel core-import-empty"><EmptyState title="Preview before importing">Choose a file to validate every row. Nothing is saved until you select Import.</EmptyState></section>}
      {preview && <>
        <div className="core-import-preview-heading">
          <div><span className="eyebrow">Import preview</span><h2>{file?.name}</h2><p>{result
            ? `${preview.total} rows · ${result.imported} imported · ${failedRows} failed`
            : `${preview.total} rows · ${validRows} ready · ${preview.rows.length - validRows} need attention`}</p></div>
          <button className="secondary-button" disabled={busy} onClick={clear}><X size={14}/>Clear file</button>
        </div>
        <div className="table-scroll hr-table-scroll"><table className="hr-table core-import-preview-table">
          <thead><tr><th>Row</th>{displayFields.map(field => <th key={field.field}>{field.label}</th>)}<th>Validation / result</th></tr></thead>
          <tbody>{preview.rows.map(row => {
            const saved = resultByRow.get(row.row);
            const message = saved?.status === "failed" ? saved.message : saved?.status === "created" ? "Created" : row.errors.join("; ");
            return <tr key={row.row}><td>{row.row}</td>{displayFields.map(field => <td key={field.field}>{String(row.payload?.[field.field] ?? "—")}</td>)}
              <td>{saved?.status === "created" ? <span className="upload-row-ready"><Check size={13}/>Created</span>
                : saved?.status === "failed" ? <span className="upload-row-error">{message}</span>
                : row.errors.length ? <span className="upload-row-error">{message}</span>
                : <span className="upload-row-ready"><Check size={13}/>Ready</span>}</td></tr>;
          })}</tbody>
        </table></div>
        <div className="core-import-footer">
          <p>Existing records are never updated. Successful rows save individually; failed rows remain listed with a reason.</p>
          <button className="primary-button" disabled={busy || !preview.valid || validRows === 0 || Boolean(result)} onClick={() => void importRows()}>
            {busy ? "Importing…" : `Import ${validRows} ${validRows === 1 ? config.singular : config.plural}`}
          </button>
        </div>
      </>}
    </> : null}
  </>;
}
