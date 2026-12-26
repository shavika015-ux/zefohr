import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowDown, ArrowUp, CirclePlus, Copy, Download, Eye, FileUp, History, Pencil, PowerOff,
  RefreshCw, Search, ShieldAlert, Sprout, Upload, X,
} from "lucide-react";
import { Link } from "wouter";
import { ApiError, api } from "../lib/api";
import { imageDataUrl } from "../lib/image-data-url";
import {
  masters, type MasterAudit, type MasterCapabilities, type MasterDependencies, type MasterReferenceKind,
  type MasterPageResult, type MasterPreview, type MasterRecord, type MasterFieldGuide, type SeedCatalogueResult,
} from "../lib/masters";
import { PageHeading } from "./workspace-layout";
import "./master-page.css";

export type MasterFieldType = "text" | "textarea" | "select" | "month" | "date" | "checkbox" | "secret" | "country" | "currency" | "timezone"
  | "integer" | "decimal" | "tristate" | "company" | "reference" | "document-types";
export type MasterField = {
  name: string; label: string; type: MasterFieldType; section: string;
  hint?: string; maxLength?: number; upper?: boolean; wide?: boolean;
  required?: boolean;
  options?: { value: string; label: string }[]; placeholder?: string; list?: string[];
  /** Display decimal values as Indian rupees. */
  money?: boolean;
  /** Tri-state labels for true / false. */
  yesNo?: [string, string];
  reference?: MasterReferenceKind;
};
export type MasterConfig = {
  key: string; title: string; singular: string; description: string;
  sections: { id: string; title: string; note?: string }[];
  fields: MasterField[];
  sorts: { value: string; label: string }[];
  logo?: { maxBytes: number; types: string[] };
  seed?: {
    label: string;
    description: string;
    actionLabel?: string;
    resultMessage?: (result: SeedCatalogueResult) => string;
  };
  cloneNote?: string;
  activationNote?: string;
  /** Table columns after the code column. Defaults to name, status, updated. */
  columns?: MasterColumn[];
  /** Field used as the human title of a record. Defaults to "name". */
  titleField?: string;
  searchPlaceholder?: string;
  emptyHint?: string;
  /** Shown in details when the record is not active. */
  inactiveWarning?: string;
  /** Extra flag beside the status pill in details. */
  detailFlag?: (r: MasterRow) => ReactNode;
  /** Records belong to one company (company_id). Enables company filter, context and guidance. */
  companyScoped?: boolean;
  /** Clone dialog also asks for a new name. */
  cloneName?: boolean;
  /** Insert-only reference catalogue top-up for a chosen company. */
  seedCatalogue?: { label: string; description: string };
};
export type MasterRow = MasterRecord & Record<string, unknown>;
export type MasterColumn = { key: string; label: string; sortField?: string; render?: (r: MasterRow) => ReactNode };
const defaultColumns: MasterColumn[] = [
  { key: "name", label: "Name", sortField: "name" },
  { key: "status", label: "Status", sortField: "status", render: (r) => <StatusPill status={r.status} /> },
  { key: "updated_at", label: "Updated", sortField: "updated_at", render: (r) => fmtDate(r.updated_at) },
];
const recordTitle = (config: MasterConfig, r: MasterRecord) => {
  const v = (r as MasterRow)[config.titleField ?? "name"];
  return typeof v === "string" && v ? v : null;
};

const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const errMsg = (e: unknown, fallback: string) => e instanceof Error ? e.message : fallback;
const fmtDate = (v: string | null) => v ? new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(v)) : "";
const fmtStamp = (v: string) => new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(v));
const formatBytes = (bytes: number) => bytes >= 1024 * 1024
  ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  : `${Math.max(1, Math.round(bytes / 1024))} KB`;
type IntlCatalog = typeof Intl & { supportedValuesOf?: (key: "currency" | "timeZone") => string[] };
const intlCatalog = Intl as IntlCatalog;
const CURRENCY_CODES = (() => {
  try {
    return intlCatalog.supportedValuesOf?.("currency") ?? ["AED","AUD","CAD","CHF","CNY","EUR","GBP","INR","JPY","NZD","QAR","SAR","SGD","USD","ZAR"];
  } catch { return ["AED","AUD","CAD","CHF","CNY","EUR","GBP","INR","JPY","NZD","QAR","SAR","SGD","USD","ZAR"]; }
})();
const CURRENCY_OPTIONS = CURRENCY_CODES.map((code) => {
  let symbol = code;
  try { symbol = new Intl.NumberFormat("en", { style: "currency", currency: code, maximumFractionDigits: 0 }).formatToParts(0).find((part) => part.type === "currency")?.value ?? code; } catch { /* keep the ISO code as its label */ }
  return { value: code, label: `${code} — ${symbol}` };
}).sort((a, b) => a.value.localeCompare(b.value));
const TIME_ZONE_IDS = (() => {
  const preferred = ["UTC", "Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Europe/London", "America/New_York"];
  try { return [...new Set([...preferred, ...(intlCatalog.supportedValuesOf?.("timeZone") ?? [])])].sort(); }
  catch { return ["America/Chicago","America/Los_Angeles","America/New_York","Asia/Dubai","Asia/Kolkata","Asia/Singapore","Australia/Sydney","Europe/London","UTC"]; }
})();
const TIME_ZONE_OPTIONS = TIME_ZONE_IDS.map((zone) => {
  let label = zone;
  try {
    const name = new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName: "long" })
      .formatToParts(new Date("2026-01-15T12:00:00Z")).find((part) => part.type === "timeZoneName")?.value;
    if (name && name !== zone) label = `${zone} — ${name}`;
  } catch { /* keep the IANA identifier as its label */ }
  return { value: zone, label };
});
type CountryOption = { code: string; name: string };
function useActiveCountryOptions(enabled: boolean) {
  const [items, setItems] = useState<CountryOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setLoading(true); setError("");
    void (async () => {
      const all: CountryOption[] = [];
      for (let page = 1; page <= 100; page++) {
        const query = new URLSearchParams({ page: String(page), page_size: "100", status: "active" });
        const result = await api<{ items: { code: string; name: string }[]; total: number }>(`/hrms/reference-masters/countries?${query}`);
        all.push(...result.items.map((item) => ({ code: item.code.toUpperCase(), name: item.name })));
        if (all.length >= result.total) return all;
        if (!result.items.length) throw new Error("The Country master returned an incomplete list. Retry loading countries.");
      }
      throw new Error("The Country master is too large to load. Contact your workspace administrator.");
    })().then((countries) => {
      if (active) setItems(countries.sort((a, b) => a.name.localeCompare(b.name)));
    }).catch((problem) => {
      if (active) setError(errMsg(problem, "Could not load the Country master."));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [enabled, retry]);
  return { items, loading, error, retry: () => setRetry((value) => value + 1) };
}

function csvCell(value: unknown) {
  let s = value == null ? "" : String(value);
  if (/^[\s\u0000-\u001f]*[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export type CompanyOption = { id: string; code: string; label: string; status: MasterRecord["status"]; usable: boolean };
/** Fallback only when metadata has no server validation_date (fixtures / older backends): UTC date. */
const todayUtc = () => new Date().toISOString().slice(0, 10);
export function isUsableCompany(c: Pick<MasterRecord, "status" | "effective_from" | "effective_to">, today: string) {
  return c.status === "active" && (!c.effective_from || c.effective_from.slice(0, 10) <= today) && (!c.effective_to || c.effective_to.slice(0, 10) >= today);
}
function useCompanies(enabled: boolean, validationDate?: string) {
  const [items, setItems] = useState<CompanyOption[] | null>(null);
  const [error, setError] = useState("");
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true; setItems(null); setError("");
    (async () => {
      const out: MasterRecord[] = [];
      for (let page = 1; page < 500; page++) {
        const r = await masters.list("companies", new URLSearchParams({ page: String(page), page_size: "100", status: "all", sort: "code", direction: "asc" }));
        out.push(...r.items);
        if (out.length >= r.total) break;
        if (r.items.length === 0 || page === 499) throw new Error("The complete company list could not be loaded. Retry before choosing a company.");
      }
      return out;
    })().then((list) => {
      if (!active) return;
      const today = validationDate && /^\d{4}-\d{2}-\d{2}$/.test(validationDate) ? validationDate : todayUtc();
      setItems(list.map((c) => ({ id: c.id, code: c.code, status: c.status, usable: isUsableCompany(c, today), label: `${c.code} · ${c.legal_name ?? "legal name not provided"}` })));
    }).catch((e) => { if (active) setError(errMsg(e, "Could not load companies.")); });
    return () => { active = false; };
  }, [enabled, n, validationDate]);
  return { items, error, retry: () => setN((x) => x + 1) };
}
type CompanyCtx = { items: CompanyOption[] | null; label: (id: unknown) => ReactNode };
function companyLabeler(items: CompanyOption[] | null) {
  return (id: unknown): ReactNode => {
    if (id == null || id === "") return <span className="mp-unknown">Not set</span>;
    const c = items?.find((x) => x.id === id);
    if (!c) return items ? <span className="mp-unknown">Company {String(id).slice(0, 8)} (not visible)</span> : <span className="mp-hint">Loading…</span>;
    return <>{c.label}{c.status !== "active" ? <span className="mp-pill none" style={{ marginLeft: 6 }}>{c.status}</span> : !c.usable ? <span className="mp-pill none" style={{ marginLeft: 6 }}>outside dates</span> : null}</>;
  };
}
function CompanySelect({ id, value, onChange, usable, label = "Company", hint }: { id: string; value: string; onChange: (v: string) => void; usable: CompanyOption[]; label?: string; hint?: string }) {
  return <label htmlFor={id}>{label}<select id={id} required value={value} onChange={(e) => onChange(e.target.value)}>
    <option value="">Select a company</option>
    {usable.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
  </select>{hint && <span className="mp-hint">{hint}</span>}</label>;
}

function ReferenceSelect({id,label,kind,companyId,value,onChange,hint,required}:{
  id:string;label:string;kind:MasterReferenceKind;companyId:string;value:string;onChange:(value:string)=>void;hint?:string;required?:boolean;
}){
  const [items,setItems]=useState<{id:string;label:string}[]>([]);
  const [cursor,setCursor]=useState<string|null>(null);
  const [search,setSearch]=useState("");
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");
  const [generation,setGeneration]=useState(0);
  const load=async(next?:string,append=false,term=search)=>{
    setLoading(true);setError("");
    try{
      const result=await masters.referenceOptions(kind,companyId,term,next);
      setItems(previous=>append?[...previous,...result.items.filter(item=>!previous.some(old=>old.id===item.id))]:result.items);
      setCursor(result.next_cursor);
    }catch(e){setError(errMsg(e,"Could not load matching records."));}
    finally{setLoading(false);}
  };
  useEffect(()=>{setItems([]);setCursor(null);setSearch("");void load(undefined,false,"");},[companyId,kind]);
  useEffect(()=>{if(generation>0)void load();},[generation]);
  const options=items.some(item=>item.id===value)||!value?items:[{id:value,label:`Saved selection (${value.slice(0,8)}…)`,...{}},...items];
  return <div className="mp-reference-field">
    <label htmlFor={`${id}-search`}>{label}</label>
    <div className="mp-reference-search"><input id={`${id}-search`} value={search} maxLength={100} placeholder={`Search ${label.toLowerCase()}`} onChange={e=>setSearch(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();setGeneration(n=>n+1);}}}/><button type="button" className="secondary-button compact-button" disabled={loading} onClick={()=>setGeneration(n=>n+1)}>Search</button></div>
    <select id={id} value={value} onChange={e=>onChange(e.target.value)} aria-label={label} required={required}>
      <option value="">Not set</option>{options.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}
    </select>
    {cursor&&<button type="button" className="secondary-button compact-button" disabled={loading} onClick={()=>void load(cursor,true)}>{loading?"Loading…":"Load more"}</button>}
    {loading&&!items.length&&<span className="mp-hint">Loading options…</span>}
    {error&&<span className="mp-hint" role="alert">{error} <button type="button" className="mp-inline-button" onClick={()=>setGeneration(n=>n+1)}>Retry</button></span>}
    {hint&&<span className="mp-hint">{hint}</span>}
    {value&&!items.some(item=>item.id===value)&&<span className="mp-hint">The saved value is retained even though it is not currently available for new assignments.</span>}
  </div>;
}

function Dialog({ open, onClose, title, subtitle, children, footer, narrow, busy }: {
  open: boolean; onClose: () => void; title: string; subtitle?: string; children: ReactNode; footer?: ReactNode; narrow?: boolean; busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  const closeRef = useRef(onClose); closeRef.current = onClose;
  useEffect(() => {
    const d = ref.current; if (!d) return;
    if (open && !d.open) { opener.current = document.activeElement; d.showModal(); }
    if (!open && d.open) { d.close(); (opener.current as HTMLElement | null)?.focus?.(); }
  }, [open]);
  return <dialog ref={ref} className={`mp-dialog ${narrow ? "narrow" : ""}`} aria-label={title}
    onCancel={(e) => { e.preventDefault(); if (!busy) closeRef.current(); }}>
    {open && <>
      <div className="mp-dialog-head"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
        <button type="button" className="icon-button" aria-label="Close" disabled={busy} onClick={onClose}><X size={17} /></button></div>
      <div className={`mp-dialog-body ${busy ? "mp-busy" : ""}`}>{children}</div>
      {footer && <div className="mp-dialog-foot">{footer}</div>}
    </>}
  </dialog>;
}

function StatusPill({ status }: { status: MasterRecord["status"] }) {
  return <span className={`mp-status ${status}`}>{status[0].toUpperCase() + status.slice(1)}</span>;
}

function useLogo(master: string, record: MasterRecord | null) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setUrl(null); setError("");
    if (!record?.has_logo) return;
    let active = true;
    masters.logo(master, record.id).then(imageDataUrl).then((dataUrl) => {
      if (active) setUrl(dataUrl);
    }).catch((e) => { if (active) setError(errMsg(e, "Logo could not be loaded.")); });
    return () => { active = false; };
  }, [master, record?.id, record?.has_logo, record?.updated_at]);
  return { url, error };
}

type FormState = Record<string, string | boolean>;
type SecretMode = Record<string, "keep" | "remove">;

function initialForm(config: MasterConfig, record: MasterRecord | null): FormState {
  const out: FormState = {};
  for (const f of config.fields) {
    if (f.type === "secret") { out[f.name] = ""; continue; }
    const raw = record ? (record as unknown as Record<string, unknown>)[f.name] : undefined;
    if (f.type === "checkbox") out[f.name] = Boolean(raw);
    else if (f.type === "tristate") out[f.name] = raw === true ? "true" : raw === false ? "false" : "";
    else out[f.name] = raw == null ? (f.name === "status" ? "draft" : "") : String(raw);
  }
  return out;
}

export function MasterPage({ config }: { config: MasterConfig }) {
  return <MasterPageInner key={config.key} config={config} />;
}

function MasterPageInner({ config }: { config: MasterConfig }) {
  const m = config.key;
  const [meta, setMeta] = useState<MasterCapabilities | null>(null);
  const [metaError, setMetaError] = useState("");
  const [data, setData] = useState<MasterPageResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState("");
  const [notice, setNotice] = useState("");
  const [pageError, setPageError] = useState("");
  const [search, setSearch] = useState(""); const [appliedSearch, setAppliedSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [sort, setSort] = useState(config.sorts[0]?.value ?? "code");
  const [order, setOrder] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1); const [pageSize, setPageSize] = useState(25);
  const [reload, setReload] = useState(0);
  const [companyFilter, setCompanyFilter] = useState("");

  const loadMeta = useCallback(() => {
    setMeta(null); setMetaError("");
    masters.meta(m).then(setMeta).catch((e) => setMetaError(errMsg(e, "Could not load permissions.")));
  }, [m]);
  useEffect(loadMeta, [loadMeta]);

  const query = useCallback(() => {
    const q = new URLSearchParams({ page: String(page), page_size: String(pageSize), sort, direction: order });
    if (appliedSearch) q.set("search", appliedSearch);
    if (status !== "all") q.set("status", status);
    if (config.companyScoped && companyFilter) q.set("company_id", companyFilter);
    return q;
  }, [page, pageSize, sort, order, appliedSearch, status, companyFilter, config.companyScoped]);
  const co = useCompanies(Boolean(config.companyScoped && meta?.ready && meta.permissions.view), meta?.validation_date);
  const usable = co.items?.filter((c) => c.usable) ?? [];
  const companyCtx: CompanyCtx = { items: co.items, label: companyLabeler(co.items) };
  const defaultCompany = usable.some((c) => c.id === companyFilter) ? companyFilter : usable.length === 1 ? usable[0].id : "";

  useEffect(() => {
    if (!meta?.ready || !meta.permissions.view) return;
    let active = true; setLoading(true); setListError("");
    masters.list(m, query()).then((r) => { if (active) setData(r); })
      .catch((e) => { if (active) setListError(errMsg(e, "Could not load records.")); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [m, meta, query, reload]);

  const refresh = () => setReload((n) => n + 1);
  const flash = (text: string) => { setNotice(text); setPageError(""); };
  const can = meta?.permissions;

  // dialogs
  const [viewing, setViewing] = useState<MasterRecord | null>(null);
  const [editing, setEditing] = useState<MasterRecord | "new" | null>(null);
  const [cloning, setCloning] = useState<MasterRecord | null>(null);
  const [deactivating, setDeactivating] = useState<MasterRecord | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [seedOpen, setSeedOpen] = useState(false);
  const [catalogueOpen, setCatalogueOpen] = useState(false);

  const toggleSort = (field: string) => {
    if (sort === field) setOrder(order === "asc" ? "desc" : "asc"); else { setSort(field); setOrder("asc"); }
    setPage(1);
  };
  const download = async (kind: "template" | "export", format: "csv" | "xlsx") => {
    setPageError("");
    try {
      const q = query(); q.delete("page"); q.delete("page_size");
      await masters.download(m, kind, format, kind === "export" ? q : undefined);
      flash(kind === "export" ? `Export started (${format.toUpperCase()}, current filters).` : `${format.toUpperCase()} template downloaded.`);
    } catch (e) { setPageError(errMsg(e, "Download failed.")); }
  };

  if (metaError) return <><PageHeading title={config.title} description={config.description} />
    <section className="state-panel"><h2>Could not load this master</h2><p>{metaError}</p><button className="secondary-button" onClick={loadMeta}><RefreshCw size={14} />Try again</button></section></>;
  if (!meta) return <><PageHeading title={config.title} description={config.description} /><SkeletonTable /></>;
  if (!meta.ready) return <><PageHeading title={config.title} description={config.description} />
    <section className="state-panel"><ShieldAlert size={26} color="#84600f" /><h2>{config.title} is not ready yet</h2>
      <p>The database changes for this master are waiting for approved migrations. No records are shown and nothing can be saved until an administrator applies them.</p>
      <button className="secondary-button" onClick={loadMeta}><RefreshCw size={14} />Check again</button></section></>;
  if (!can?.view) return <><PageHeading title={config.title} description={config.description} />
    <section className="state-panel"><h2>You don't have access to {config.title.toLowerCase()}.</h2><p>Ask your workspace owner for master-data access.</p></section></>;

  const filtered = Boolean(appliedSearch) || status !== "all" || Boolean(config.companyScoped && companyFilter);
  const scoped = Boolean(config.companyScoped);
  const noCompany = scoped && (!co.items || usable.length === 0);
  const needCompany = noCompany ? "Needs an active, currently effective company" : undefined;
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  const columns = scoped
    ? [{ key: "company_id", label: "Company", render: (r: MasterRow) => companyCtx.items?.find((c) => c.id === r.company_id)?.code ?? companyCtx.label(r.company_id) }, ...(config.columns ?? defaultColumns)]
    : config.columns ?? defaultColumns;
  const cell = (v: unknown) => v == null || v === "" ? <span className="mp-hint">—</span> : String(v);
  const sortHead = (field: string, label: string, key?: string) => config.sorts.some((s) => s.value === field)
    ? <th key={key} aria-sort={sort === field ? (order === "asc" ? "ascending" : "descending") : "none"}><button type="button" onClick={() => toggleSort(field)}>{label}{sort === field && (order === "asc" ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}</button></th>
    : <th key={key}>{label}</th>;

  return <div className="mp-root">
    <PageHeading title={config.title} description={config.description} action={<div className="mp-actions">
      {can.create && config.seedCatalogue && <button className="secondary-button" disabled={noCompany} title={needCompany} onClick={() => setCatalogueOpen(true)}><Sprout size={15} />{config.seedCatalogue.label}</button>}
      {can.import && <button className="secondary-button" disabled={noCompany} title={needCompany} onClick={() => setImportOpen(true)}><FileUp size={15} />Import</button>}
      {can.create && <button className="primary-button" disabled={noCompany} title={needCompany} onClick={() => { setNotice(""); setEditing("new"); }}><CirclePlus size={16} />Add {config.singular}</button>}
    </div>} />
    {notice && <p className="success-banner" role="status">{notice}</p>}
    {pageError && <p className="error-banner" role="alert">{pageError}</p>}
    {scoped && co.error && <p className="error-banner" role="alert">Companies could not be loaded: {co.error} Creating, importing and catalogue top-up stay disabled. <button type="button" className="secondary-button compact-button" onClick={co.retry}><RefreshCw size={12} />Retry</button></p>}
    {scoped && !co.items && !co.error && <p className="mp-hint" role="status">Loading companies…</p>}
    {scoped && co.items && usable.length === 0 && <div className="mp-warn" role="note">
      <strong>No usable company yet.</strong> {config.title} belong to one company. Creating, importing and catalogue top-up need a company that is active and currently within its effective dates.{" "}
      <Link href="/settings/account" className="mp-link">Open Manage Account</Link> to activate or verify one first.</div>}

    <form className="mp-toolbar" role="search" onSubmit={(e) => { e.preventDefault(); setAppliedSearch(search.trim()); setPage(1); }}>
      <label className="hr-search"><span className="sr-only" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>Search</span><Search size={16} /><input aria-label={`Search ${config.title.toLowerCase()}`} placeholder={config.searchPlaceholder ?? "Search code or name"} value={search} onChange={(e) => setSearch(e.target.value)} /></label>
      {scoped && <label>Company<select aria-label="Filter by company" value={companyFilter} disabled={!co.items} onChange={(e) => { setCompanyFilter(e.target.value); setPage(1); }}>
        <option value="">All companies</option>
        {co.items?.map((c) => <option key={c.id} value={c.id}>{c.label}{c.usable ? "" : ` (${c.status === "active" ? "outside dates" : c.status})`}</option>)}</select></label>}
      <label>Status<select aria-label="Filter by status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="all">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option><option value="draft">Draft</option></select></label>
      <label>Sort by<select value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }}>{config.sorts.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></label>
      <label>Order<select value={order} onChange={(e) => { setOrder(e.target.value as "asc" | "desc"); setPage(1); }}><option value="asc">Ascending</option><option value="desc">Descending</option></select></label>
      <button className="secondary-button">Search</button>
      {filtered && <button type="button" className="secondary-button" onClick={() => { setSearch(""); setAppliedSearch(""); setStatus("all"); setCompanyFilter(""); setPage(1); }}>Clear</button>}
      {can.export && <>
        <button type="button" className="secondary-button" onClick={() => void download("export", "csv")}><Download size={14} />CSV</button>
        <button type="button" className="secondary-button" onClick={() => void download("export", "xlsx")}><Download size={14} />XLSX</button>
      </>}
    </form>

    {listError ? <section className="state-panel"><h2>Records could not be loaded</h2><p>{listError}</p><button className="secondary-button" onClick={refresh}><RefreshCw size={14} />Retry</button></section>
      : !data ? <SkeletonTable />
      : data.total === 0 ? <section className="state-panel">
          <h2>{filtered ? "No matching records" : `No ${config.title.toLowerCase()} yet`}</h2>
          <p>{filtered ? "Change the search, company or status filter." : config.emptyHint ?? `Add the first ${config.singular} to get started.`}</p>
          {!filtered && <div className="mp-actions" style={{ justifyContent: "center", marginTop: 12 }}>
            {can.create && <button className="primary-button" disabled={noCompany} title={needCompany} onClick={() => setEditing("new")}><CirclePlus size={15} />Add {config.singular}</button>}
            {can.create && config.seedCatalogue && <button className="secondary-button" disabled={noCompany} title={needCompany} onClick={() => setCatalogueOpen(true)}>{config.seedCatalogue.label}</button>}
            {can.create && config.seed && <button className="secondary-button" onClick={() => setSeedOpen(true)}>{config.seed.label}</button>}
          </div>}
        </section>
      : <>
        <div className="mp-summary"><span><strong>{data.total}</strong> {data.total === 1 ? config.singular : "records"}{filtered ? " match filters" : ""}</span>{loading && <span role="status">Updating…</span>}</div>
        <div className="mp-table-wrap">
          <table className={`mp-table ${loading ? "mp-busy" : ""}`}>
            <thead><tr>{sortHead("code", "Code")}{columns.map((c) => c.sortField ? sortHead(c.sortField, c.label, c.key) : <th key={c.key}>{c.label}</th>)}<th><span style={{ position: "absolute", left: -9999 }}>Actions</span></th></tr></thead>
            <tbody>{data.items.map((r) => <tr key={r.id}>
              <td className="mp-code">{r.code}</td>
              {columns.map((c) => <td key={c.key}>{c.render ? c.render(r as MasterRow) : cell((r as MasterRow)[c.key])}</td>)}
              <td><div className="mp-row-actions">
                <button className="secondary-button compact-button" onClick={() => setViewing(r)} aria-label={`View ${r.code}`}><Eye size={13} />View</button>
                {can.edit && <button className="secondary-button compact-button" onClick={() => setEditing(r)} aria-label={`Edit ${r.code}`}><Pencil size={13} />Edit</button>}
                {can.create && <button className="icon-button" title="Clone as draft" aria-label={`Clone ${r.code} as draft`} onClick={() => setCloning(r)}><Copy size={14} /></button>}
                {can.deactivate && r.status !== "inactive" && <button className="icon-button" title="Deactivate" aria-label={`Deactivate ${r.code}`} onClick={() => setDeactivating(r)}><PowerOff size={14} /></button>}
              </div></td>
            </tr>)}</tbody>
          </table>
        </div>
        <div className="mp-pager">
          <div><label style={{ flexDirection: "row", alignItems: "center" }}>Rows<select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}>{[10, 25, 50, 100].map((n) => <option key={n}>{n}</option>)}</select></label></div>
          <div><button className="secondary-button compact-button" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>Previous</button>
            <span>Page {data.page} of {totalPages}</span>
            <button className="secondary-button compact-button" disabled={page >= totalPages || loading} onClick={() => setPage(page + 1)}>Next</button></div>
        </div>
      </>}
    {can.import && <p className="mp-hint" style={{ marginTop: 12 }}>Templates: <button className="secondary-button compact-button" onClick={() => void download("template", "csv")}>CSV</button> <button className="secondary-button compact-button" onClick={() => void download("template", "xlsx")}>XLSX</button></p>}

    <DetailDialog config={config} companies={companyCtx} record={viewing} canEdit={can.edit} onClose={() => setViewing(null)} onEdit={(r) => { setViewing(null); setEditing(r); }} onChanged={(r) => { setViewing(r); refresh(); }} />
    <EditDialog config={config} companies={companyCtx} usable={usable} defaultCompany={defaultCompany} canEdit={can.edit} target={editing} onClose={() => setEditing(null)} onSaved={(text, r) => { flash(text); refresh(); if (r) setEditing(r); else setEditing(null); }} />
    <CloneDialog config={config} record={cloning} onClose={() => setCloning(null)} onDone={(r) => { setCloning(null); flash(`Draft ${r.code} created. Complete its own details before activation.`); refresh(); }} />
    <DeactivateDialog master={m} record={deactivating} onClose={() => setDeactivating(null)} onDone={(r) => { setDeactivating(null); flash(`${r.code} deactivated.`); refresh(); }} />
    <ImportDialog master={m} scoped={scoped} usable={usable} defaultCompany={defaultCompany} fieldGuide={meta.field_guide??[]} open={importOpen} onClose={() => setImportOpen(false)} onDone={(n) => { setImportOpen(false); flash(`${n} records imported.`); refresh(); }} />
    {config.seedCatalogue && <CatalogueDialog master={m} title={config.seedCatalogue.label} description={config.seedCatalogue.description} open={catalogueOpen} usable={usable} defaultCompany={defaultCompany}
      onClose={() => setCatalogueOpen(false)} onDone={(r, code) => { setCatalogueOpen(false); flash(`Catalogue top-up for ${code}: ${r.created} created, ${r.matched} already present, ${r.skipped} skipped. Policy fields stay blank.`); refresh(); }} />}
    {config.seed && <Dialog narrow open={seedOpen} onClose={() => setSeedOpen(false)} title={config.seed.label}
      footer={<><button className="secondary-button" onClick={() => setSeedOpen(false)}>Cancel</button><button className="primary-button" onClick={async () => {
        try {
          const r = await masters.seed(m); setSeedOpen(false);
          flash(config.seed?.resultMessage?.(r) ??
            (r.created ? `${r.created} placeholder draft profiles created. Fill in real details before activation.` : "No drafts created — records already exist."));
          refresh();
        }
        catch (e) { setSeedOpen(false); setPageError(errMsg(e, "Could not create drafts.")); }
      }}>{config.seed.actionLabel ?? "Create placeholder drafts"}</button></>}>
      <p className="mp-warn">{config.seed.description}</p>
    </Dialog>}
  </div>;
}

function SkeletonTable() {
  return <div className="mp-table-wrap" aria-busy="true" aria-label="Loading records" style={{ padding: 16, display: "grid", gap: 12 }}>
    {Array.from({ length: 6 }).map((_, i) => <div key={i} className="mp-skeleton" style={{ width: `${92 - i * 7}%` }} />)}
  </div>;
}

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
function displayValue(f: MasterField, r: MasterRecord, companies?: CompanyCtx): ReactNode {
  if (f.type === "company") return companies ? companies.label((r as MasterRow)[f.name]) : String((r as MasterRow)[f.name] ?? "");
  if (f.type === "tristate") { const v = (r as MasterRow)[f.name]; return v === true ? (f.yesNo?.[0] ?? "Yes") : v === false ? (f.yesNo?.[1] ?? "No") : <span className="mp-unknown">Not set</span>; }
  if (f.type === "secret") return r.registration_present?.[f.name] ? <span className="mp-pill">On file (hidden)</span> : <span className="mp-pill none">Not provided</span>;
  const v = (r as unknown as Record<string, unknown>)[f.name];
  if (f.type === "checkbox") return v ? "Yes" : <span className="mp-unknown">Not confirmed</span>;
  if (v == null || v === "") return <span className="mp-unknown">Not provided</span>;
  if (f.type === "month") return MONTHS[Number(v) - 1] ?? String(v);
  if (f.type === "date") return fmtDate(String(v));
  if (f.type === "decimal" && f.money) return `INR ${inr.format(Number(v))}`;
  if (f.type === "select") return f.options?.find((o) => o.value === String(v))?.label ?? String(v);
  return String(v);
}

function DetailDialog({ config, companies, record, canEdit, onClose, onEdit, onChanged }: {
  config: MasterConfig; companies: CompanyCtx; record: MasterRecord | null; canEdit: boolean; onClose: () => void; onEdit: (r: MasterRecord) => void; onChanged: (r: MasterRecord) => void;
}) {
  const [tab, setTab] = useState<"details" | "history">("details");
  const [audit, setAudit] = useState<MasterAudit[] | null>(null);
  const [auditError, setAuditError] = useState("");
  const [fresh, setFresh] = useState<MasterRecord | null>(null);
  const [error, setError] = useState("");
  const [logoDisplayError, setLogoDisplayError] = useState("");
  const [busy, setBusy] = useState(false);
  const r = fresh ?? record;
  const logo = useLogo(config.key, r);
  useEffect(() => {
    setTab("details"); setAudit(null); setAuditError(""); setFresh(null); setError(""); setLogoDisplayError("");
    if (!record) return;
    let active = true;
    masters.get(config.key, record.id).then((x) => { if (active) setFresh(x); }).catch((e) => { if (active) setError(errMsg(e, "Could not refresh record.")); });
    return () => { active = false; };
  }, [config.key, record?.id]);
  const loadAudit = () => {
    if (!r) return; setAudit(null); setAuditError("");
    masters.audit(config.key, r.id).then((x) => setAudit(x.items)).catch((e) => setAuditError(errMsg(e, "Could not load history.")));
  };
  useEffect(() => { if (tab === "history") loadAudit(); }, [tab]);
  const removeLogo = async () => {
    if (!r || !window.confirm("Remove this logo?")) return;
    setBusy(true); setError("");
    try { const x = await masters.removeLogo(config.key, r.id); setFresh(x); onChanged(x); } catch (e) { setError(errMsg(e, "Could not remove logo.")); } finally { setBusy(false); }
  };
  return <Dialog open={Boolean(record)} onClose={onClose} busy={busy} title={r ? recordTitle(config, r) ?? `${r.code} (name not provided)` : ""}
    subtitle={r ? `${r.code} · updated ${fmtDate(r.updated_at)}` : ""}
    footer={<><button className="secondary-button" onClick={onClose}>Close</button>{canEdit && r && <button className="primary-button" onClick={() => onEdit(r)}><Pencil size={14} />Edit</button>}</>}>
    {r && <>
      <div className="mp-tabs" role="tablist">
        <button role="tab" aria-selected={tab === "details"} onClick={() => setTab("details")}>Details</button>
        <button role="tab" aria-selected={tab === "history"} onClick={() => setTab("history")}><History size={12} /> Audit history</button>
      </div>
      {error && <p className="error-banner" role="alert">{error}</p>}
      {tab === "details" ? <>
        <p style={{ display: "flex", gap: 8, alignItems: "center", margin: "0 0 12px" }}><StatusPill status={r.status} />{config.detailFlag?.(r as MasterRow)}</p>
        {r.status !== "active" && config.inactiveWarning && <p className="mp-warn">{config.inactiveWarning}</p>}
        {config.logo && <div className="mp-section"><div className="mp-logo-row"><div className="mp-logo">{logo.url && !logoDisplayError ? <img src={logo.url} alt={`${r.code} logo`} onError={() => setLogoDisplayError("The saved logo image could not be displayed.")} /> : logo.error || logoDisplayError ? "Logo unavailable" : r.has_logo ? "Loading…" : "No logo"}</div>
          {canEdit && r.has_logo && <button className="secondary-button compact-button" onClick={() => void removeLogo()}>Remove logo</button>}</div></div>}
        {(logo.error || logoDisplayError) && <p className="mp-logo-error" role="alert">{logo.error || logoDisplayError}</p>}
        {config.sections.map((s) => <div key={s.id} className="mp-section"><h3 style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: ".05em", color: "#113453", margin: "0 0 8px" }}>{s.title}</h3>
          <dl className="mp-dl">{config.fields.filter((f) => f.section === s.id).map((f) => <div key={f.name} style={{ display: "contents" }}><dt>{f.label}</dt><dd>{displayValue(f, r, companies)}</dd></div>)}</dl></div>)}
      </> : auditError ? <div><p className="error-banner" role="alert">{auditError}</p><button className="secondary-button" onClick={loadAudit}>Retry</button></div>
        : !audit ? <div style={{ display: "grid", gap: 8 }}>{[0, 1, 2].map((i) => <div key={i} className="mp-skeleton" />)}</div>
        : audit.length === 0 ? <p className="mp-hint">No history recorded yet.</p>
        : <ul className="mp-audit">{audit.map((a) => {
          const fieldLabel = (k: string) => config.fields.find((f) => f.name === k)?.label ?? k.replace(/_/g, " ");
          const keys = Array.isArray(a.changed_fields)
            ? a.changed_fields.filter((k): k is string => typeof k === "string")
            : Array.from(new Set([...Object.keys(a.before_value ?? {}), ...Object.keys(a.after_value ?? {})]))
              .filter((k) => JSON.stringify(a.before_value?.[k]) !== JSON.stringify(a.after_value?.[k]));
          return <li key={a.id}><strong>{a.action.replace(/[._]/g, " ")}</strong><small>{fmtStamp(a.created_at)} · user {a.actor_user_id.slice(0, 8)}</small>
            {keys.length > 0 && <small>Changed: {keys.map((k) => fieldLabel(k)).join(", ")}</small>}</li>;
        })}</ul>}
    </>}
  </Dialog>;
}

function EditDialog({ config, companies, usable, defaultCompany, canEdit, target, onClose, onSaved }: {
  config: MasterConfig; companies: CompanyCtx; usable: CompanyOption[]; defaultCompany: string; canEdit: boolean; target: MasterRecord | "new" | null; onClose: () => void; onSaved: (text: string, keepOpen: MasterRecord | null) => void;
}) {
  const explicitRecord = target && target !== "new" ? target : null;
  const [createdDraft, setCreatedDraft] = useState<MasterRecord | null>(null);
  const record = explicitRecord ?? (target === "new" ? createdDraft : null);
  const [form, setForm] = useState<FormState>({});
  const [secrets, setSecrets] = useState<SecretMode>({});
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [logoPreviewError, setLogoPreviewError] = useState("");
  const [logoError, setLogoError] = useState("");
  const countries = useActiveCountryOptions(config.key === "companies" && Boolean(target));
  const existingLogo = useLogo(config.key, record);
  useEffect(() => {
    if (!target) { setCreatedDraft(null); return; }
    const init = initialForm(config, explicitRecord);
    if (!explicitRecord) for (const f of config.fields) if (f.type === "company") init[f.name] = defaultCompany;
    setCreatedDraft(null); setForm(init); setSecrets({}); setConfirmRemove(false); setDirty(false); setError(""); setLogoFile(null); setLogoError(""); setLogoPreviewError("");
    window.setTimeout(() => document.getElementById(`mp-form-${config.key}`)?.querySelector<HTMLElement>("input:not([disabled]):not([type=file]), select:not([disabled]), textarea:not([disabled])")?.focus(), 30);
  }, [target]);
  useEffect(() => {
    if (!logoFile) { setLogoPreview(null); setLogoPreviewError(""); return; }
    let active = true;
    setLogoPreview(null);
    setLogoPreviewError("");
    void imageDataUrl(logoFile).then((dataUrl) => {
      if (active) setLogoPreview(dataUrl);
    }).catch(() => {
      if (active) setLogoPreviewError("The selected file could not be read for preview. Choose a valid PNG, JPEG, or SVG image.");
    });
    return () => { active = false; };
  }, [logoFile]);
  const set = (name: string, value: string | boolean) => { setForm((f) => ({ ...f, [name]: value })); setDirty(true); };
  const removals = Object.entries(secrets).filter(([, v]) => v === "remove").map(([k]) => k);
  const close = () => { if (dirty && !window.confirm("Discard unsaved changes?")) return; onClose(); };
  const pickLogo = (file: File | undefined) => {
    if (!file || !config.logo) return;
    setLogoError(""); setError("");
    const extension = file.name.toLowerCase().split(".").pop();
    const allowedExtensions = new Set(["png", "jpg", "jpeg", "svg"]);
    if (!config.logo.types.includes(file.type) && !allowedExtensions.has(extension ?? "")) {
      setLogoFile(null); setLogoError("Unsupported image. Choose a PNG, JPEG, or SVG file.");
      return;
    }
    if (file.size > config.logo.maxBytes) {
      setLogoFile(null); setLogoError(`This image is ${formatBytes(file.size)}. Choose a file no larger than ${formatBytes(config.logo.maxBytes)}.`);
      return;
    }
    setLogoFile(file); setDirty(true);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError("");
    if (removals.length && !confirmRemove) { setError("Confirm that you want to remove the selected registrations."); return; }
    const body: Record<string, unknown> = {};
    const problems: string[] = [];
    for (const f of config.fields) {
      if (f.type === "company") {
        if (record) continue; // company is fixed once created
        const c = String(form[f.name] ?? "");
        if (!usable.some((u) => u.id === c)) problems.push("Select an active, currently effective company.");
        else body[f.name] = c;
        continue;
      }
      if (f.required && !String(form[f.name] ?? "").trim()) { problems.push(`${f.label} is required.`); continue; }
      const v = form[f.name];
      if (f.type === "secret") {
        if (secrets[f.name] === "remove") body[f.name] = null;
        else if (typeof v === "string" && v.trim()) body[f.name] = v.trim().toUpperCase();
        continue;
      }
      if (f.type === "checkbox") { body[f.name] = Boolean(v); continue; }
      if (f.type === "document-types") { body[f.name] = String(v ?? "").split(/[,\n;]/).map(code=>code.trim()).filter(Boolean); continue; }
      if (f.name === "status" && record && v === record.status) continue;
      const s = typeof v === "string" ? v.trim() : "";
      if (!record && !s) continue;
      if (!s) { body[f.name] = null; continue; }
      if (f.type === "integer") { if (!/^\d+$/.test(s)) problems.push(`${f.label} must be a whole number of 0 or more.`); else body[f.name] = Number(s); continue; }
      if (f.type === "decimal") { const t = s.replace(/,/g, ""); if (!/^\d+(\.\d{1,2})?$/.test(t)) problems.push(`${f.label} must be an amount with up to 2 decimals.`); else body[f.name] = Number(t); continue; }
      if (f.type === "tristate") { body[f.name] = s === "true"; continue; }
      body[f.name] = f.type === "month" ? Number(s) : f.upper ? s.toUpperCase() : s;
    }
    if (problems.length) { setError(problems.join(" ")); return; }
    setBusy(true);
    let saved: MasterRecord;
    try { saved = record ? await masters.update(config.key, record.id, body) : await masters.create(config.key, body); }
    catch (x) { setBusy(false); setError(x instanceof ApiError ? x.message : errMsg(x, "Could not save.")); return; }
    if (logoFile) {
      try { saved = await masters.uploadLogo(config.key, saved.id, logoFile); }
      catch (x) {
        if (!record) setCreatedDraft(saved);
        setBusy(false);
        setError(`Company details were saved, but the logo upload failed: ${errMsg(x, "unknown error")}. Your changes are safe. Keep this form open and click Save changes to retry the logo.`);
        return;
      }
    }
    setBusy(false); setDirty(false);
    onSaved(record ? `${saved.code} updated.` : `${saved.code} created as ${saved.status}.`, null);
  };
  const renderField = (f: MasterField) => {
    const id = `mp-${config.key}-${f.name}`;
    const hint = f.hint && <span className="mp-hint">{f.hint}</span>;
    if (f.type === "country") {
      const current = String(form[f.name] ?? "");
      const found = countries.items.some((item) => item.code === current);
      return <label key={f.name} htmlFor={id}>{f.label}
        <select id={id} value={current} disabled={countries.loading} onChange={(e) => set(f.name, e.target.value)}>
          <option value="">{countries.loading ? "Loading countries…" : "Choose a country"}</option>
          {current && !found && <option value={current}>{current} — saved value not in active Country master</option>}
          {countries.items.map((item) => <option key={item.code} value={item.code}>{item.name} ({item.code})</option>)}
        </select>
        {countries.error && <span className="mp-logo-error" role="alert">{countries.error} <button type="button" className="mp-inline-button" onClick={countries.retry}>Retry</button></span>}
        {!countries.loading && !countries.error && countries.items.length === 0 && <span className="mp-hint">No active countries are configured. Add one in <Link href="/masters/reference-data">Master Data → Country, state, city &amp; banks</Link>, then retry.</span>}
        {hint}
      </label>;
    }
    if (f.type === "currency" || f.type === "timezone") {
      const current = String(form[f.name] ?? "");
      const options = f.type === "currency" ? CURRENCY_OPTIONS : TIME_ZONE_OPTIONS;
      const found = options.some((option) => option.value === current);
      return <label key={f.name} htmlFor={id}>{f.label}
        <select id={id} value={current} onChange={(e) => set(f.name, e.target.value)}>
          <option value="">Choose {f.type === "currency" ? "a currency" : "a time zone"}</option>
          {current && !found && <option value={current}>{current} — saved value not in the current list</option>}
          {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
        {hint}
      </label>;
    }
    if (f.type === "checkbox") return <label key={f.name} className={`mp-check ${f.wide ? "wide" : ""}`}><input id={id} type="checkbox" checked={Boolean(form[f.name])} onChange={(e) => set(f.name, e.target.checked)} /><span>{f.label}{hint && <><br />{hint}</>}</span></label>;
    if (f.type === "secret") {
      const present = record?.registration_present?.[f.name];
      const removing = secrets[f.name] === "remove";
      return <label key={f.name} className={f.wide ? "wide" : ""}><span style={{ display: "flex", gap: 6, alignItems: "center" }}>{f.label}{record && (removing ? <span className="mp-pill remove">Will be removed</span> : present ? <span className="mp-pill">On file</span> : <span className="mp-pill none">Not provided</span>)}</span>
        <span className="mp-secret-row"><input id={id} autoComplete="off" spellCheck={false} disabled={removing} maxLength={f.maxLength} placeholder={record && present ? "Leave blank to keep current value" : f.placeholder} value={String(form[f.name] ?? "")} onChange={(e) => set(f.name, e.target.value)} />
          {record && present && <button type="button" className="secondary-button compact-button" onClick={() => { setSecrets((s) => ({ ...s, [f.name]: removing ? "keep" : "remove" })); set(f.name, ""); }}>{removing ? "Undo" : "Remove"}</button>}</span>{hint}</label>;
    }
    if (f.type === "company") {
      if (record) return <label key={f.name} htmlFor={id} className={f.wide ? "wide" : ""}>{f.label}
        <span id={id} className="mp-readonly" aria-readonly="true" tabIndex={0}>{companies.label((record as MasterRow)[f.name])}</span>
        <span className="mp-hint">Company cannot change after creation. Clone or create a record in the other company instead.</span></label>;
      return <div key={f.name} className={f.wide ? "wide" : ""}><CompanySelect id={id} label={f.label} value={String(form[f.name] ?? "")} onChange={(v) => set(f.name, v)} usable={usable} hint={f.hint} /></div>;
    }
    if (f.type === "reference") {
      return <div key={f.name} className={`mp-reference-wrap ${f.wide ? "wide" : ""}`}><ReferenceSelect
        id={id} label={f.label} kind={f.reference ?? "departments"}
        companyId={String(form.company_id ?? record?.company_id ?? "")}
        value={String(form[f.name] ?? "")} onChange={(value)=>set(f.name,value)} hint={f.hint} required={f.required}
      /></div>;
    }
    if(f.type==="document-types"){
      const selected=String(form[f.name]??"").split(/[,\n;]/).map(code=>code.trim()).filter(Boolean);
      return <div key={f.name} className={`mp-document-types ${f.wide?"wide":""}`}>
        <span>{f.label}</span><DocumentTypePicker selected={selected} onChange={codes=>set(f.name,codes.join(", "))} />
        {hint}
      </div>;
    }
    const common = { id, value: String(form[f.name] ?? ""), onChange: (e: { target: { value: string } }) => set(f.name, e.target.value) };
    let control: ReactNode;
    if (f.type === "tristate") control = <select {...common}><option value="">Not set</option><option value="true">{f.yesNo?.[0] ?? "Yes"}</option><option value="false">{f.yesNo?.[1] ?? "No"}</option></select>;
    else if (f.type === "integer" || f.type === "decimal") control = <input {...common} type="text" inputMode={f.type === "integer" ? "numeric" : "decimal"} autoComplete="off" placeholder={f.placeholder ?? "Not set"} />;
    else if (f.type === "textarea") control = <textarea {...common} maxLength={f.maxLength} rows={3} />;
    else if (f.type === "select" || f.type === "month") {
      const opts = f.type === "month" ? MONTHS.map((l, i) => ({ value: String(i + 1), label: l })) : f.options ?? [];
      const isStatus = f.name === "status";
      control = <select {...common}>
        {!isStatus && <option value="">Not set</option>}
        {opts.filter((o) => !isStatus || ((o.value !== "inactive" || record?.status === "inactive") && (o.value !== "draft" || record?.status !== "active"))).map((o) => <option key={o.value} value={o.value} disabled={isStatus && o.value === "inactive"}>{o.label}</option>)}
      </select>;
    } else control = <input {...common} type={f.type === "date" ? "date" : "text"} maxLength={f.maxLength} placeholder={f.placeholder} list={f.list ? `${id}-list` : undefined} style={f.upper ? { textTransform: "uppercase" } : undefined} />;
    return <label key={f.name} htmlFor={id} className={f.wide ? "wide" : ""}>{f.label}{control}{f.name === "status" && record?.status === "active" && <span className="mp-hint">Active records cannot return to draft. Deactivate it first.</span>}{f.list && <datalist id={`${id}-list`}>{f.list.map((x) => <option key={x} value={x} />)}</datalist>}{hint}</label>;
  };
  const wantsActive = form.status === "active" && record?.status !== "active";
  return <Dialog open={Boolean(target)} onClose={close} busy={busy}
    title={record ? `Edit ${record.code}` : `Add ${config.singular}`}
    subtitle={record ? "Registration numbers are never shown. Leave blank to keep what is on file." : "Unknown details can stay blank. The record will be saved as a draft."}
    footer={<><button type="button" className="secondary-button" onClick={close} disabled={busy}>{dirty ? "Discard" : "Cancel"}</button>
      <button type="submit" form={`mp-form-${config.key}`} className="primary-button" disabled={busy}>{busy ? "Saving…" : record ? "Save changes" : `Create ${config.singular}`}</button></>}>
    <form id={`mp-form-${config.key}`} onSubmit={(e) => void submit(e)} noValidate>
      {error && <p className="error-banner" role="alert">{error}</p>}
      {record?.status === "inactive" && <p className="mp-warn">This record is inactive. Setting status to Active will re-run the activation checks.</p>}
      {wantsActive && config.activationNote && <p className="mp-warn">{config.activationNote}</p>}
      {config.logo && !canEdit && <p className="mp-hint">Logo upload needs edit permission. Ask an administrator to add the logo after creation.</p>}
      {config.logo && canEdit && <fieldset className="mp-section"><legend>Logo</legend><p>PNG, JPEG or SVG, up to 2 MB. The image preview appears immediately; upload completes when you save.</p>
        <div className="mp-logo-row"><div className="mp-logo">{logoPreview && !logoPreviewError ? <img src={logoPreview} alt="Selected logo preview" onError={() => setLogoPreviewError("The selected file could not be previewed. Choose a valid PNG, JPEG, or SVG image.")} /> : logoPreviewError ? "Preview failed" : existingLogo.url ? <img src={existingLogo.url} alt="Current logo" onError={() => setLogoPreviewError("The saved logo could not be displayed. Choose and save the image again.")} /> : "No logo"}</div>
          <label className="secondary-button mp-logo-browse"><Upload size={14} />Browse<input type="file" accept=".png,.jpg,.jpeg,.svg,image/png,image/jpeg,image/svg+xml" aria-label="Browse for company logo" onChange={(e) => { pickLogo(e.currentTarget.files?.[0]); e.currentTarget.value = ""; }} /></label>
          {logoFile && <button type="button" className="secondary-button compact-button" onClick={() => setLogoFile(null)}>Clear selection</button>}</div>
        {logoError && <p className="mp-logo-error" role="alert">{logoError}</p>}
        {logoPreviewError && <p className="mp-logo-error" role="alert">{logoPreviewError}</p>}
        {existingLogo.error && !logoFile && <p className="mp-logo-error" role="alert">{existingLogo.error}</p>}
      </fieldset>}
      {config.sections.map((s) => <fieldset key={s.id} className="mp-section"><legend>{s.title}</legend>{s.note && <p>{s.note}</p>}
        <div className="mp-grid">{config.fields.filter((f) => f.section === s.id).map((f) => renderField(f))}</div>
        {s.id === "registrations" && removals.length > 0 && <label className="mp-check mp-warn mp-danger" style={{ marginTop: 10 }}><input type="checkbox" checked={confirmRemove} onChange={(e) => setConfirmRemove(e.target.checked)} /><span>I confirm removing {removals.join(", ").toUpperCase()} from this record.</span></label>}
      </fieldset>)}
    </form>
  </Dialog>;
}

function DocumentTypePicker({selected,onChange}:{selected:string[];onChange:(codes:string[])=>void}){
  const [items,setItems]=useState<{code:string;name:string}[]>([]);
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(true);
  useEffect(()=>{
    let active=true;
    const query=new URLSearchParams({page:"1",page_size:"100",status:"active",sort:"name",direction:"asc"});
    masters.list("document-types",query).then(result=>{
      if(active)setItems(result.items.filter(item=>item.code&&item.name).map(item=>({code:item.code,name:item.name!})));
    }).catch(problem=>{if(active)setError(errMsg(problem,"Could not load document types."));})
      .finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[]);
  return <div className="mp-document-type-picker" role="group" aria-label="Checklist document types">
    {loading&&<span className="mp-hint">Loading active document types…</span>}
    {error&&<span className="mp-hint" role="alert">{error}</span>}
    {!loading&&!error&&!items.length&&<span className="mp-hint">Create active document types first.</span>}
    {items.map(item=><label key={item.code}><input type="checkbox" checked={selected.includes(item.code)}
      onChange={event=>onChange(event.target.checked?[...selected,item.code]:selected.filter(code=>code!==item.code))}/>
      <span>{item.name} <small>{item.code}</small></span></label>)}
  </div>;
}

function CloneDialog({ config, record, onClose, onDone }: { config: MasterConfig; record: MasterRecord | null; onClose: () => void; onDone: (r: MasterRecord) => void }) {
  const [code, setCode] = useState(""); const [name, setName] = useState(""); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { setCode(""); setName(""); setError(""); }, [record?.id]);
  const go = async (e: FormEvent) => {
    e.preventDefault(); if (!record) return; setBusy(true); setError("");
    try { onDone(await masters.clone(config.key, record.id, code.trim().toUpperCase(), config.cloneName ? name.trim() : undefined)); } catch (x) { setError(errMsg(x, "Could not clone.")); } finally { setBusy(false); }
  };
  return <Dialog narrow open={Boolean(record)} onClose={onClose} busy={busy} title={`Clone ${record?.code ?? ""} as draft`}
    footer={<><button className="secondary-button" onClick={onClose}>Cancel</button><button className="primary-button" form="mp-clone" disabled={busy || !code.trim() || (config.cloneName && !name.trim())}>Create draft</button></>}>
    <form id="mp-clone" onSubmit={(e) => void go(e)}>
      <p className="mp-warn">{config.cloneNote}</p>
      {error && <p className="error-banner" role="alert">{error}</p>}
      <label>New code<input autoFocus required maxLength={40} value={code} onChange={(e) => setCode(e.target.value)} style={{ textTransform: "uppercase" }} /></label>
      {config.cloneName && <label style={{ marginTop: 10 }}>New name<input required maxLength={160} value={name} onChange={(e) => setName(e.target.value)} placeholder={recordTitle(config, record ?? ({} as MasterRecord)) ?? ""} /></label>}
    </form>
  </Dialog>;
}

function DeactivateDialog({ master, record, onClose, onDone }: { master: string; record: MasterRecord | null; onClose: () => void; onDone: (r: MasterRecord) => void }) {
  const [deps, setDeps] = useState<MasterDependencies | null>(null); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const load = () => { if (!record) return; setDeps(null); setError(""); masters.dependencies(master, record.id).then(setDeps).catch((e) => setError(errMsg(e, "Could not check dependencies."))); };
  useEffect(load, [record?.id]);
  const go = async () => { if (!record) return; setBusy(true); setError(""); try { onDone(await masters.deactivate(master, record.id)); } catch (e) { setError(errMsg(e, "Could not deactivate.")); } finally { setBusy(false); } };
  const blocked = !deps || deps.total > 0;
  return <Dialog narrow open={Boolean(record)} onClose={onClose} busy={busy} title={`Deactivate ${record?.code ?? ""}`}
    footer={<><button className="secondary-button" onClick={onClose}>Cancel</button><button className="primary-button" disabled={busy || blocked} onClick={() => void go()}><PowerOff size={14} />Deactivate</button></>}>
    {error && <p className="error-banner" role="alert">{error} <button className="secondary-button compact-button" onClick={load}>Retry</button></p>}
    {!deps && !error ? <div style={{ display: "grid", gap: 8 }} aria-busy="true"><div className="mp-skeleton" /><div className="mp-skeleton" /></div>
      : deps && deps.total > 0 ? <><p className="mp-warn mp-danger">In use by {deps.total} linked records. Reassign them before deactivating.</p>
        <ul className="mp-audit">{deps.items.map((d) => <li key={d.module}><strong>{d.module.replace(/_/g, " ")}</strong> · {d.count}<small>{d.examples.map((x) => x.label).join(", ")}{d.count > d.examples.length ? "…" : ""}</small></li>)}</ul></>
      : deps && <p>No records depend on this entry. Deactivating keeps its history but stops it being selectable. You can reactivate it later by editing its status, which re-runs activation checks.</p>}
  </Dialog>;
}

function ImportDialog({ master, scoped, usable, defaultCompany, fieldGuide, open, onClose, onDone }: { master: string; scoped: boolean; usable: CompanyOption[]; defaultCompany: string; fieldGuide: MasterFieldGuide[]; open: boolean; onClose: () => void; onDone: (n: number) => void }) {
  const [file, setFile] = useState<File | null>(null); const [preview, setPreview] = useState<MasterPreview | null>(null);
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const [company, setCompany] = useState(""); const [fileKey, setFileKey] = useState(0);
  const [templateBusy,setTemplateBusy]=useState<"csv"|"xlsx"|null>(null);
  useEffect(() => { if (open) { setFile(null); setPreview(null); setError(""); setCompany(defaultCompany); setFileKey((k) => k + 1); } }, [open]);
  const changeCompany = (v: string) => { setCompany(v); setFile(null); setPreview(null); setError(""); setFileKey((k) => k + 1); };
  const blocked = scoped && !company;
  const pick = async (f: File | undefined) => {
    setPreview(null); setError(""); if (!f) return;
    if (!/\.(csv|xlsx)$/i.test(f.name)) { setError("Choose a .csv or .xlsx file."); return; }
    if (blocked) { setError("Select the company these rows belong to first."); return; }
    setFile(f); setBusy(true);
    try { setPreview(await masters.preview(master, f, scoped ? company : undefined)); } catch (e) { setError(errMsg(e, "Could not validate file.")); } finally { setBusy(false); }
  };
  const errorsCsv = () => {
    if (!preview) return;
    const lines = [["row", "code", "error"].join(",")];
    for (const r of preview.rows) for (const e of r.errors) lines.push([r.row, r.code, e].map(csvCell).join(","));
    const blob = new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `${master}-import-errors.csv`; document.body.append(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const commit = async () => {
    if (!file) return; setBusy(true); setError("");
    try { const r = await masters.commitImport(master, file, scoped ? company : undefined); onDone(r.imported); } catch (e) { setError(errMsg(e, "Import failed. Nothing was saved.")); } finally { setBusy(false); }
  };
  const downloadTemplate=async(format:"csv"|"xlsx")=>{
    setTemplateBusy(format);setError("");
    try{await masters.download(master,"template",format);}
    catch(problem){setError(errMsg(problem,"Could not download the template."));}
    finally{setTemplateBusy(null);}
  };
  const errRows = preview?.rows.filter((r) => r.errors.length) ?? [];
  return <Dialog open={open} onClose={onClose} busy={busy} title="Import records" subtitle="Upload a CSV or XLSX built from the template. Nothing is saved until you confirm."
    footer={<><button className="secondary-button" onClick={onClose}>Cancel</button>
      {errRows.length > 0 && <button className="secondary-button" onClick={errorsCsv}><Download size={14} />Download errors</button>}
      <button className="primary-button" disabled={busy || blocked || !preview?.valid} onClick={() => void commit()}>Confirm import</button></>}>
    {scoped && <div style={{ marginBottom: 12 }}><CompanySelect id={`mp-${master}-import-company`} label="Company context" value={company} onChange={changeCompany} usable={usable}
      hint="Blank company_id cells are filled with this company. Rows naming a different company are rejected. Changing it clears the preview." /></div>}
    <section className="mp-import-guide" aria-label="Download import templates and field guide">
      <div><strong>Download a blank template</strong><p>Excel downloads as .xlsx and includes a second worksheet listing each field and whether it is required, optional, or conditional.</p></div>
      <div className="mp-actions">
        <button type="button" className="secondary-button compact-button" disabled={Boolean(templateBusy)} onClick={()=>void downloadTemplate("xlsx")}>
          <Download size={13}/>{templateBusy==="xlsx"?"Preparing…":"Excel template (.xlsx)"}
        </button>
        <button type="button" className="secondary-button compact-button" disabled={Boolean(templateBusy)} onClick={()=>void downloadTemplate("csv")}>
          <Download size={13}/>{templateBusy==="csv"?"Preparing…":"CSV template"}
        </button>
      </div>
      {fieldGuide.length>0&&<details>
        <summary>View mandatory and optional fields</summary>
        <div className="mp-table-wrap"><table className="mp-table mp-preview-table">
          <thead><tr><th>Field</th><th>Requirement</th><th>Details</th></tr></thead>
          <tbody>{fieldGuide.map(item=><tr key={item.field}><td><strong>{item.label}</strong><small className="mp-guide-code">{item.field}</small></td><td>{item.requirement}</td><td>{item.notes}</td></tr>)}</tbody>
        </table></div>
      </details>}
    </section>
    <label>Import file<input key={fileKey} disabled={blocked} type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => void pick(e.target.files?.[0])} /></label>
    {busy && <p className="mp-hint" role="status">Working…</p>}
    {error && <p className="error-banner" role="alert" style={{ marginTop: 12 }}>{error}</p>}
    {preview && <div style={{ marginTop: 14 }}>
      {preview.valid ? <p className="success-banner" role="status">{preview.total} rows passed validation. The server checks again on commit.</p>
        : <p className="error-banner" role="alert">{errRows.length} of {preview.total} rows have errors. Fix the file and upload again.</p>}
      {preview.rows.length > 0 && <div className="mp-table-wrap"><table className="mp-table mp-preview-table"><thead><tr><th>Row</th><th>Code</th><th>Result</th></tr></thead>
        <tbody>{preview.rows.map((r) => <tr key={r.row}><td>{r.row}</td><td className="mp-code">{r.code}</td><td>{r.errors.length ? <span className="mp-err">{r.errors.join("; ")}</span> : "OK"}</td></tr>)}</tbody></table></div>}
    </div>}
  </Dialog>;
}

function CatalogueDialog({ master, title, description, open, usable, defaultCompany, onClose, onDone }: {
  master: string; title: string; description: string; open: boolean; usable: CompanyOption[]; defaultCompany: string;
  onClose: () => void; onDone: (r: SeedCatalogueResult, code: string) => void;
}) {
  const [company, setCompany] = useState(""); const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setCompany(defaultCompany); setConfirm(false); setError(""); } }, [open]);
  const chosen = usable.find((c) => c.id === company);
  const go = async (e: FormEvent) => {
    e.preventDefault(); if (!chosen || !confirm) return; setBusy(true); setError("");
    try { onDone(await masters.seedCatalogue(master, chosen.id), chosen.code); } catch (x) { setError(errMsg(x, "Catalogue top-up failed. Nothing was changed.")); } finally { setBusy(false); }
  };
  return <Dialog narrow open={open} onClose={onClose} busy={busy} title={title} subtitle="Insert-only. Existing records are never changed."
    footer={<><button type="button" className="secondary-button" onClick={onClose}>Cancel</button><button className="primary-button" form={`mp-catalogue-${master}`} disabled={busy || !chosen || !confirm}>{busy ? "Adding…" : "Add missing entries"}</button></>}>
    <form id={`mp-catalogue-${master}`} onSubmit={(e) => void go(e)}>
      <p className="mp-warn">{description}</p>
      {error && <p className="error-banner" role="alert">{error}</p>}
      <CompanySelect id={`mp-${master}-catalogue-company`} value={company} onChange={(v) => { setCompany(v); setConfirm(false); }} usable={usable} />
      <label className="mp-check" style={{ marginTop: 12 }}><input type="checkbox" checked={confirm} disabled={!chosen} onChange={(e) => setConfirm(e.target.checked)} />
        <span>Add missing catalogue entries as active references to {chosen ? chosen.label : "the selected company"}. They are not configured compensation or benefits; salary, notice, probation and benefit fields stay blank.</span></label>
    </form>
  </Dialog>;
}
