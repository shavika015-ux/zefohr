import { useEffect, useState, type FormEvent } from "react";
import { FolderOpen } from "lucide-react";
import { apiResponse, downloadBlob } from "../lib/api";
import { EmptyState, LoadingState } from "../components/ui";
import { masters } from "../lib/masters";
import { messageOf } from "../modules/core/pages/employee-wall-parts";
import { MyPosts, usePosts } from "./my-feeds";
import type { MyProfileData } from "./my-profile-data";
import { Table } from "./my-profile-ui";

type Folder = "contracts" | "policies" | "payslips" | "personal";
type FileRow = { key: string; folder: Folder; name: string; owner: string; at: string; size: string; path: string };
type DocumentType = { id: string; name: string; max_size_mb: number; allowed_formats: string; applicable_employee_types: string };
const sizeLabel = (bytes: number) => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
const fullDate = (value: string) => new Date(value).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });

function UploadForm({ employeeId, employmentType, onDone }: { employeeId: string; employmentType?: string; onDone: () => Promise<void> }) {
  const [types, setTypes] = useState<DocumentType[] | null>(null);
  const [typeId, setTypeId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    void masters.list("document-types", new URLSearchParams({ page: "1", page_size: "100", status: "active", sort: "name", direction: "asc" }))
      .then((page) => setTypes((page.items as unknown as DocumentType[]).filter((type) => {
        const allowed = (type.applicable_employee_types ?? "").split(/[,\n;]/).map((value) => value.trim()).filter(Boolean);
        return !allowed.length || allowed.includes(employmentType ?? "");
      })))
      .catch((problem) => { setTypes([]); setError(messageOf(problem, "Could not load document types.")); });
  }, [employmentType]);
  const type = types?.find((item) => item.id === typeId);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!type || !file) return;
    if (file.size > Number(type.max_size_mb) * 1048576) { setError(`Choose a file no larger than ${type.max_size_mb} MB.`); return; }
    setBusy(true); setError("");
    try {
      await apiResponse(`/hrms/core/employees/${encodeURIComponent(employeeId)}/documents`, {
        method: "POST", body: file,
        headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name), "X-File-Media-Type": file.type, "X-Document-Type-Id": type.id },
      });
      await onDone();
    } catch (problem) { setError(messageOf(problem, "Could not upload this file.")); setBusy(false); }
  };
  return <form className="my-upload" onSubmit={(event) => void submit(event)}>
    <label className="profile-field">Document type<select required value={typeId} onChange={(event) => setTypeId(event.target.value)}><option value="">{types ? "Choose a type" : "Loading…"}</option>{types?.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    <label className="profile-field">File<input type="file" required accept={type?.allowed_formats.split(/[,\n;]/).map((value) => value.trim().toLowerCase()).filter(Boolean).map((format) => `.${format}`).join(",") || ".pdf,.jpg,.jpeg,.png"} onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></label>
    <button type="submit" className="my-button is-primary" disabled={busy || !type || !file}>{busy ? "Uploading…" : "Save file"}</button>
    {error && <p className="employee-wall-error" role="alert">{error}</p>}
  </form>;
}

export function MyFiles({ data }: { data: MyProfileData }) {
  const { documents, payslips, me, canUpload } = data;
  const [folder, setFolder] = useState<Folder | null>(null);
  const policies = usePosts("policy");
  const [uploading, setUploading] = useState(false);
  const [opening, setOpening] = useState("");
  const [error, setError] = useState("");
  const files: FileRow[] = [
    ...(documents.value?.items ?? []).map((file): FileRow => ({
      key: `document-${file.id}`, folder: /offer|contract|appointment|agreement|increment|experience/i.test(file.document_type_name ?? "") ? "contracts" : "personal",
      name: file.file_name, owner: "HR Team", at: file.created_at, size: sizeLabel(file.byte_size), path: `/hrms/core/employees/me/documents/${encodeURIComponent(file.id)}/content`,
    })),
    ...(payslips.value?.items ?? []).map((slip): FileRow => ({
      key: `payslip-${slip.run_id}`, folder: "payslips", name: `Payslip-${slip.period_start.slice(0, 7)}.pdf`, owner: "Payroll", at: slip.locked_at, size: "—", path: `/hrms/payroll/my/${encodeURIComponent(slip.run_id)}/payslip`,
    })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const folders: Array<[Folder, string, string]> = [["contracts", "Offer & contracts", documents.off], ["policies", "Policies", ""], ["payslips", "Payslips", payslips.off || (payslips.value?.hidden ? "Your company does not show payslips here. Contact payroll for a copy." : "")], ["personal", "Personal documents", documents.off]];
  const shown = files.filter((file) => !folder || file.folder === folder);
  const employeeId = me.value?.employee.id;
  const uploadBlocked = !canUpload ? "HR adds files to your record" : !employeeId ? "Your employee record is still loading or not linked" : "";
  const download = async (file: FileRow) => {
    setOpening(file.key); setError("");
    try { downloadBlob(await (await apiResponse(file.path)).blob(), file.name); }
    catch (problem) { setError(messageOf(problem, "Could not download this file.")); }
    finally { setOpening(""); }
  };

  return <>
    <div className="my-stats">{folders.map(([id, name, off]) => {
      const count = id === "policies" ? policies.value?.items.length ?? 0 : files.filter((file) => file.folder === id).length;
      return <button key={id} type="button" className="employee-wall-card my-folder" aria-pressed={folder === id} onClick={() => setFolder(folder === id ? null : id)}>
        <span aria-hidden="true"><FolderOpen size={20} /></span><span><strong>{name}</strong><small>{off ? "Not available" : `${count} ${id === "policies" ? count === 1 ? "policy" : "policies" : count === 1 ? "file" : "files"}`}</small></span></button>;
    })}</div>
    {folder === "policies" ? <MyPosts kind="policy" posts={policies} /> : <section className="employee-wall-card my-card">
      <div className="my-card-head"><h2>{folder ? folders.find(([id]) => id === folder)?.[1] : "Recent files"}</h2>
        <button type="button" className="my-button is-primary" disabled={Boolean(uploadBlocked)} title={uploadBlocked || undefined} aria-expanded={uploading} onClick={() => setUploading(!uploading)}>Upload</button></div>
      {uploading && employeeId && <UploadForm employeeId={employeeId} employmentType={me.value?.employee.employment_type} onDone={async () => { await documents.reload(); setUploading(false); }} />}
      {[error, documents.error, payslips.error].filter(Boolean).map((problem) => <p key={problem} className="employee-wall-error" role="alert">{problem}</p>)}
      {documents.busy || payslips.busy ? <LoadingState label="Loading files…" />
        : <Table head={["Name", "Owner", "Modified", "Size"]} empty={<EmptyState title="No files here yet">{folders.find(([id]) => id === folder)?.[2] || (documents.off && payslips.off ? documents.off : "Files HR adds to your record and your payslips will appear here.")}</EmptyState>}
          rows={shown.map((file) => ({ key: file.key, cells: [
            <button type="button" className="my-file" aria-label={`Download ${file.name}`} disabled={opening === file.key} onClick={() => void download(file)}><span aria-hidden="true">{(file.name.split(".").pop() ?? "").slice(0, 4).toUpperCase()}</span>{file.name}</button>,
            file.owner, fullDate(file.at), file.size] }))} />}
    </section>}
  </>;
}
