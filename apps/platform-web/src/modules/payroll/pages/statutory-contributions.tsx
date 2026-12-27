import { useEffect, useState, type FormEvent } from "react";
import { Activity, AlertCircle, Archive, CalendarDays, ChevronDown, CirclePlus, Clock3, Pencil, RefreshCw, Save, ShieldCheck, X } from "lucide-react";
import { api } from "../../../lib/api";

type ContributionType = "pf" | "esi";
type RuleStatus = "active" | "inactive";
type Rule = {
  id: string;
  contribution_type: ContributionType;
  wage_ceiling: string | null;
  employee_rate: string;
  employer_rate: string;
  epf_rate: string|null;
  eps_rate: string|null;
  effective_from: string;
  effective_to: string | null;
  status: RuleStatus;
  created_at: string;
  updated_at: string;
};
type AuditEntry = {
  id: string;
  action: string;
  actor_user_id: string;
  changed_fields: unknown;
  before_value: unknown;
  after_value: unknown;
  created_at: string;
};
type RuleForm = {
  wage_ceiling: string;
  employee_rate: string;
  employer_rate: string;
  epf_rate: string;
  eps_rate: string;
  effective_from: string;
  effective_to: string;
};

const BASE_PATH = "/hrms/payroll/setup/statutory-contributions";
const blankForm: RuleForm = { wage_ceiling: "", employee_rate: "", employer_rate: "", epf_rate:"",eps_rate:"",effective_from: "", effective_to: "" };
// Central rates as reported in December 2026; confirm them against the notifications. They only fill the form: the user reviews and saves them.
const standardRates: Record<ContributionType, { values: RuleForm; note: string; source: string }> = {
  pf: {
    values: { wage_ceiling: "25000", employee_rate: "12", employer_rate: "12", epf_rate: "3.67", eps_rate: "8.33", effective_from: "2026-09-17", effective_to: "" },
    note: "Wage ceiling ₹25,000 from 17 September 2026, notification S.O. 5109(E). For earlier months, add a separate rule with the earlier ceiling.",
    source: "https://www.labour.gov.in/static/uploads/2026/09/4f607a88c5342aeb980c6b999997caab.pdf",
  },
  esi: {
    values: { wage_ceiling: "21000", employee_rate: "0.75", employer_rate: "3.25", epf_rate: "", eps_rate: "", effective_from: "2026-11-21", effective_to: "" },
    note: "Wage ceiling ₹21,000, notified again from 21 November 2026, S.O. 6339(E). The ceiling for employees with a disability is ₹25,000.",
    source: "https://www.scconline.com/blog/post/2026/11/23/esi-wage-ceiling-social-security-code-2026/",
  },
};
const contributionName: Record<ContributionType, string> = { pf: "Provident Fund (PF)", esi: "Employee State Insurance (ESI)" };

function dateLabel(value: string | null | undefined) {
  if (!value) return "No end date";
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" }).format(date);
}

function jsonLabel(value: unknown) {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value;
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}

type PublishedRuleReference = {
  id: string; rule_code: string; jurisdiction_type: string; state_code: string;
  zone_code: string; version: number; effective_from: string; effective_to: string | null;
  rule_data: Record<string, unknown>; source_title: string | null; source_reference: string | null;
  source_url: string | null;
};
const publishedRuleLabels: Record<string,string> = {
  pf:"Provident Fund",esi:"ESI",professional_tax:"Professional Tax",lwf:"Labour Welfare Fund",
  minimum_wage:"Minimum wage",bonus:"Bonus",gratuity:"Gratuity",
};

function PublishedRuleReferences() {
  const [date,setDate]=useState(()=>new Date().toISOString().slice(0,10));
  const [stateCode,setStateCode]=useState("");
  const [items,setItems]=useState<PublishedRuleReference[]>([]);
  const [ready,setReady]=useState<boolean|null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);setError("");
    const query=new URLSearchParams({date});
    if(stateCode.trim())query.set("state_code",stateCode.trim().toUpperCase());
    void api<{items:PublishedRuleReference[];ready:boolean}>(`/hrms/payroll/setup/statutory-rule-sets?${query}`,{signal:controller.signal})
      .then(result=>{if(!controller.signal.aborted){setItems(result.items);setReady(result.ready);}})
      .catch(problem=>{if(!controller.signal.aborted)setError(problem instanceof Error?problem.message:"Could not load published statutory references.");})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return()=>controller.abort();
  },[date,stateCode]);
  return <section className="sc-platform-rules" aria-label="Published platform statutory references">
    <div className="sc-platform-rules-head"><div><h3>Published platform references</h3><p>Read-only citations for the selected date. These do not replace your workspace payroll rules.</p></div>
      <label>Effective date<input type="date" value={date} onChange={event=>setDate(event.target.value)}/></label>
      <label>State code<input maxLength={3} value={stateCode} onChange={event=>setStateCode(event.target.value.toUpperCase())} placeholder="Optional"/></label>
    </div>
    {error&&<div className="sc-error-state" role="alert">{error}</div>}
    {loading?<div className="sc-loading" aria-live="polite"><div className="sc-skeleton"/></div>
      :ready===false?<div className="sc-no-platform-rules">The central statutory reference catalogue is not available until its platform database migration is applied.</div>
      :items.length===0?<div className="sc-no-platform-rules">No published references cover this date and state filter.</div>
      :<div className="sc-platform-rule-list">{items.map(rule=><article key={rule.id}>
        <div><strong>{publishedRuleLabels[rule.rule_code]??rule.rule_code.replaceAll("_"," ")}</strong><small>{rule.jurisdiction_type==="all_india"?"All India":rule.zone_code?`${rule.state_code} · ${rule.zone_code}`:rule.state_code} · v{rule.version}</small></div>
        <div className="sc-platform-rule-period">{dateLabel(rule.effective_from)} – {dateLabel(rule.effective_to)}</div>
        <details><summary>View cited values</summary><pre>{jsonLabel(rule.rule_data)}</pre></details>
        <div className="sc-platform-source"><span>{rule.source_title||"Source title not set"}{rule.source_reference?` · ${rule.source_reference}`:""}</span>
          {rule.source_url?.startsWith("https://")&&<a href={rule.source_url} target="_blank" rel="noreferrer">Open source</a>}
        </div>
      </article>)}</div>}
  </section>;
}

export function StatutoryContributionsPanel({ initialType = "pf", onSaved }: { initialType?: ContributionType; onSaved?: (type: ContributionType) => void } = {}) {
  const [type, setType] = useState<ContributionType>(initialType);
  const [rules, setRules] = useState<Rule[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [form, setForm] = useState<RuleForm>(blankForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deactivateId, setDeactivateId] = useState<string | null>(null);
  const [auditFor, setAuditFor] = useState<string | null>(null);
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState("");

  const loadRules = async () => {
    setLoading(true);
    setLoadError("");
    try {
      const result = await api<{ items: Rule[] }>(`${BASE_PATH}?contribution_type=${type}`);
      setRules(result.items);
    } catch (problem) {
      setLoadError(problem instanceof Error ? problem.message : "Could not load contribution rules.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { setType(initialType); }, [initialType]);
  useEffect(() => { void loadRules(); }, [type]);

  const openCreate = () => {
    setEditingId(null);
    setForm(blankForm);
    setFormOpen(true);
    setFeedback(null);
  };

  const openStandard = () => {
    setEditingId(null);
    setForm(standardRates[type].values);
    setFormOpen(true);
    setFeedback(null);
  };

  const openEdit = (rule: Rule) => {
    setEditingId(rule.id);
    setForm({
      wage_ceiling: rule.wage_ceiling ?? "",
      employee_rate: rule.employee_rate,
      employer_rate: rule.employer_rate,
      epf_rate:rule.epf_rate??"",
      eps_rate:rule.eps_rate??"",
      effective_from: rule.effective_from.slice(0, 10),
      effective_to: rule.effective_to?.slice(0, 10) ?? "",
    });
    setFormOpen(true);
    setFeedback(null);
  };

  const saveRule = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setFeedback(null);
    const payload = {
      contribution_type: type,
      wage_ceiling: form.wage_ceiling.trim() || null,
      employee_rate: form.employee_rate.trim(),
      employer_rate: form.employer_rate.trim(),
      epf_rate:type==="pf"?(form.epf_rate.trim()||null):null,
      eps_rate:type==="pf"?(form.eps_rate.trim()||null):null,
      effective_from: form.effective_from,
      effective_to: form.effective_to || null,
    };
    try {
      await api<Rule>(editingId ? `${BASE_PATH}/${encodeURIComponent(editingId)}` : BASE_PATH, {
        method: editingId ? "PUT" : "POST",
        body: JSON.stringify(payload),
      });
      setFormOpen(false);
      setEditingId(null);
      setFeedback({ kind: "success", text: editingId ? "Contribution rule updated." : "Contribution rule created and active." });
      await loadRules();
      onSaved?.(type);
    } catch (problem) {
      setFeedback({ kind: "error", text: problem instanceof Error ? problem.message : "Could not save this contribution rule." });
    } finally {
      setBusy(false);
    }
  };

  const deactivateRule = async (id: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      await api(`${BASE_PATH}/${encodeURIComponent(id)}/deactivate`, { method: "POST" });
      setDeactivateId(null);
      setFeedback({ kind: "success", text: "Contribution rule deactivated. Its history is retained." });
      await loadRules();
    } catch (problem) {
      setFeedback({ kind: "error", text: problem instanceof Error ? problem.message : "Could not deactivate this rule." });
    } finally {
      setBusy(false);
    }
  };

  const loadAudit = async (id: string) => {
    setAuditEntries([]);
    setAuditError("");
    setAuditLoading(true);
    try {
      const result = await api<{ items: AuditEntry[] }>(`${BASE_PATH}/${encodeURIComponent(id)}/audit`);
      setAuditEntries(result.items);
    } catch (problem) {
      setAuditError(problem instanceof Error ? problem.message : "Could not load audit history.");
    } finally {
      setAuditLoading(false);
    }
  };

  const toggleAudit = (id: string) => {
    if (auditFor === id) {
      setAuditFor(null);
      return;
    }
    setAuditFor(id);
    void loadAudit(id);
  };

  return <section className="stat-contrib" aria-labelledby="stat-contrib-heading">
    <style>{`
      .stat-contrib{container-type:inline-size;--sc-ink:#183b54;--sc-muted:#627c8e;--sc-line:#dce1e9;--sc-paper:#fbfdfc;--sc-teal:#14408d;color:var(--sc-ink)}
      .sc-header{display:flex;align-items:flex-start;justify-content:space-between;gap:18px;margin:0 0 20px}
      .sc-heading{display:flex;gap:13px;align-items:flex-start}
      .sc-mark{display:grid;place-items:center;flex:0 0 39px;height:39px;border:1px solid #cfd7e6;border-radius:12px;background:#eaeef6;color:#26477f}
      .sc-header h2{font-size:17px;letter-spacing:-.025em;color:var(--sc-ink)}
      .sc-header p{margin-top:5px;max-width:640px;font-size:11px;line-height:1.7;color:var(--sc-muted)}
      .sc-tabs{display:flex;gap:5px;padding:4px;border:1px solid var(--sc-line);border-radius:10px;background:#f4f5f8;flex-shrink:0}
      .sc-tabs button{min-height:34px;padding:0 13px;border:0;border-radius:7px;background:transparent;color:#567082;font-size:11px;font-weight:650}
      .sc-tabs button[aria-selected=true]{background:#fff;color:#163873;box-shadow:0 1px 4px #153d5017}
      .sc-notice{display:flex;align-items:flex-start;gap:10px;margin:0 0 18px;padding:12px 14px;border:1px solid #eadcb8;border-radius:10px;background:#fff9eb;color:#755c2e;font-size:10px;line-height:1.75}
      .sc-notice svg{flex:0 0 auto;margin-top:2px;color:#a27a2a}
      .sc-toolbar{display:flex;align-items:center;justify-content:space-between;gap:14px;margin:0 0 13px}
      .sc-toolbar p{font-size:11px;color:var(--sc-muted)}
      .sc-list{display:grid;gap:10px}
      .sc-rule{overflow:hidden;border:1px solid var(--sc-line);border-radius:12px;background:var(--sc-paper);transition:border-color .18s,box-shadow .18s}
      .sc-rule:hover{border-color:#bec8d9;box-shadow:0 4px 16px #1843540a}
      .sc-rule-main{display:grid;grid-template-columns:minmax(170px,1.25fr) repeat(3,minmax(100px,.8fr)) minmax(155px,1fr) auto;align-items:center;gap:15px;padding:16px 17px}
      .sc-rule-title{display:flex;align-items:center;gap:8px;min-width:0}
      .sc-rule-title strong{font-size:12px;font-weight:650;color:#294a60}
      .sc-badge{display:inline-flex;align-items:center;gap:5px;padding:4px 7px;border-radius:30px;background:#e6f5ed;color:#347057;font-size:9px;font-weight:700;text-transform:capitalize}
      .sc-badge.inactive{background:#eeeff2;color:#6c7e87}
      .sc-badge i{width:5px;height:5px;border-radius:50%;background:currentColor}
      .sc-stat span,.sc-period span{display:block;color:#78909d;font-size:9px;letter-spacing:.04em;text-transform:uppercase}
      .sc-stat strong{display:block;margin-top:5px;color:#304e63;font:500 12px "IBM Plex Mono",monospace}
      .sc-period strong{display:block;margin-top:5px;font-size:10px;font-weight:550;color:#496477}
      .sc-actions{display:flex;align-items:center;justify-content:flex-end;gap:5px}
      .sc-actions button{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:31px;padding:0 9px;border:1px solid #d9dee7;border-radius:7px;background:#fff;color:#49687b;font-size:10px;font-weight:600}
      .sc-actions button:hover:not(:disabled){background:#edf1f7;border-color:#bdc8db;color:#213e70}
      .sc-actions .sc-icon-button{width:31px;padding:0}
      .sc-actions .sc-deactivate{color:#96604e}
      .sc-confirm{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 17px;border-top:1px solid #eee3da;background:#fff9f4;color:#805744;font-size:10px}
      .sc-confirm > div{display:flex;gap:7px}
      .sc-confirm button{border:1px solid #e8d7ca;border-radius:6px;padding:6px 9px;background:#fff;color:#805744;font:600 10px inherit}
      .sc-audit{padding:14px 17px 17px;border-top:1px solid #e5e8ed;background:#f5f6f9}
      .sc-audit h3{display:flex;align-items:center;gap:7px;margin-bottom:12px;font-size:10px;color:#455674}
      .sc-audit-entry{display:grid;grid-template-columns:minmax(140px,.7fr) minmax(110px,.5fr) 1fr 1fr;gap:12px;padding:10px 0;border-top:1px solid #e3ece9}
      .sc-audit-entry > div{min-width:0}
      .sc-audit-entry small{display:block;margin-bottom:4px;color:#799099;font-size:8px;text-transform:uppercase;letter-spacing:.07em}
      .sc-audit-entry strong{font-size:10px;color:#4c6876;font-weight:600}
      .sc-audit-entry pre{max-height:100px;overflow:auto;margin:0;white-space:pre-wrap;overflow-wrap:anywhere;color:#56717c;font:9px/1.55 "IBM Plex Mono",monospace}
      .sc-form{margin:0 0 18px;padding:18px;border:1px solid #cfd6e3;border-radius:12px;background:#f5faf8}
      .sc-form-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:14px}
      .sc-form-head h3{font-size:13px;color:#294a60}
      .sc-form-head p{margin-top:4px;color:#718997;font-size:10px}
      .sc-form-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
      .sc-form label{display:flex;flex-direction:column;gap:6px;color:#486477;font-size:10px;font-weight:650}
      .sc-form input{width:100%;min-height:37px;padding:8px 10px;border:1px solid #d5dae3;border-radius:7px;background:#fff;color:#29475f;font:11px "DM Sans",sans-serif}
      .sc-field-help{color:#81949e;font-size:9px;font-weight:400;line-height:1.5}
      .sc-form-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:13px}
      .sc-form-foot p{color:#728894;font-size:9px;line-height:1.55}
      .sc-form-buttons{display:flex;gap:7px;flex-shrink:0}
      .sc-form-buttons button{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:35px;padding:0 12px;border:1px solid #d7dbe3;border-radius:8px;background:#fff;color:#4e6978;font-size:10px;font-weight:650}
      .sc-form-buttons .sc-submit{border-color:#153c53;background:#153c53;color:#fff}
      .sc-feedback{margin:0 0 12px;padding:10px 12px;border:1px solid;border-radius:8px;font-size:10px;line-height:1.6}
      .sc-feedback.success{border-color:#c7dfd1;background:#eff8f1;color:#356c4c}
      .sc-feedback.error{border-color:#edceca;background:#fff4f1;color:#974d43}
      .sc-error-state{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:15px;border:1px solid #edceca;border-radius:10px;background:#fff5f2;color:#8f4b42;font-size:11px}
      .sc-error-state button{display:flex;align-items:center;gap:6px;padding:7px 10px;border:1px solid #e8c8c3;border-radius:7px;background:white;color:#8f4b42;font-size:10px}
      .sc-loading{display:grid;gap:9px;padding:6px 0}
      .sc-skeleton{height:72px;border:1px solid #e1e4ea;border-radius:11px;background:linear-gradient(90deg,#f3f4f7 25%,#eaf1ef 48%,#f3f4f7 70%);background-size:200% 100%;animation:sc-shimmer 1.5s ease-in-out infinite}
      @keyframes sc-shimmer{to{background-position:-200% 0}}
      .sc-empty{display:grid;justify-items:center;padding:34px 20px;border:1px dashed #cdd4df;border-radius:12px;background:#f8fbfa;text-align:center}
      .sc-empty-icon{display:grid;place-items:center;width:38px;height:38px;border:1px solid #d2d9e5;border-radius:12px;background:#edf7f4;color:#3c5785}
      .sc-empty h3{margin-top:12px;color:#34566a;font-size:12px}
      .sc-empty p{max-width:370px;margin-top:6px;color:#748b96;font-size:10px;line-height:1.7}
      .sc-empty button{margin-top:13px}
       .sc-standard{display:flex;align-items:center;gap:10px;margin-bottom:14px;color:#5b7383;font-size:10px;line-height:1.55}
       .sc-standard button{flex:0 0 auto}
       .sc-standard a{color:#28628b;font-weight:700}
       .sc-empty-actions{display:flex;flex-wrap:wrap;justify-content:center;gap:8px}
       @media(max-width:600px){.sc-standard{align-items:flex-start;flex-direction:column}}
       .sc-no-audit{color:#7a9099;font-size:10px}
       .sc-platform-rules{margin-top:20px;padding:15px;border:1px solid #d8e2ec;border-radius:11px;background:#f8fbfe}
       .sc-platform-rules-head{display:flex;align-items:flex-end;flex-wrap:wrap;gap:10px;margin-bottom:12px}
       .sc-platform-rules-head>div{flex:1 1 240px}
       .sc-platform-rules-head h3{color:#294a60;font-size:12px}
       .sc-platform-rules-head p{margin-top:4px;color:#718997;font-size:9px;line-height:1.5}
       .sc-platform-rules-head label{display:grid;gap:4px;color:#526b80;font-size:9px}
       .sc-platform-rules-head input{min-height:31px;padding:6px 8px;border:1px solid #d5dae3;border-radius:6px;background:white;color:#29475f;font:10px "DM Sans",sans-serif}
       .sc-platform-rule-list{display:grid;gap:7px}
       .sc-platform-rule-list article{display:grid;grid-template-columns:1.2fr 1fr;gap:8px;padding:10px;border:1px solid #e1e8ef;border-radius:8px;background:#fff}
       .sc-platform-rule-list article>div:first-child{display:grid;gap:3px}
       .sc-platform-rule-list strong{color:#31556f;font-size:10px}
       .sc-platform-rule-list small,.sc-platform-rule-period{color:#788d9c;font-size:9px}
       .sc-platform-rule-list details,.sc-platform-source{grid-column:1/-1}
       .sc-platform-rule-list summary{color:#496b84;font-size:9px;cursor:pointer}
       .sc-platform-rule-list pre{max-height:180px;overflow:auto;margin-top:6px;padding:8px;border-radius:6px;background:#f5f8fb;color:#50677b;font-size:9px;white-space:pre-wrap}
       .sc-platform-source{display:flex;justify-content:space-between;gap:8px;color:#718694;font-size:9px}
       .sc-platform-source a{color:#28628b;font-weight:700}
       .sc-no-platform-rules{padding:12px;border:1px dashed #d5dfe8;border-radius:8px;color:#718594;font-size:9px;line-height:1.5}
      @container(max-width:920px){.sc-rule-main{grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.sc-rule-title{grid-column:1/-1}.sc-actions{grid-column:1/-1;justify-content:flex-start}.sc-period{grid-column:span 1}}
       @media(max-width:600px){.sc-header{flex-direction:column}.sc-tabs{width:100%}.sc-tabs button{flex:1}.sc-rule-main{grid-template-columns:repeat(2,minmax(0,1fr));padding:13px}.sc-period{grid-column:auto}.sc-actions{flex-wrap:wrap}.sc-form-grid{grid-template-columns:1fr}.sc-form-foot{align-items:flex-start;flex-direction:column}.sc-form-buttons{width:100%}.sc-form-buttons button{flex:1}.sc-audit-entry{grid-template-columns:1fr 1fr}.sc-confirm{align-items:flex-start;flex-direction:column}.sc-platform-rules-head>div{flex-basis:100%}.sc-platform-rules-head label{flex:1}.sc-platform-rule-list article{grid-template-columns:1fr}}
    `}</style>
    <div className="sc-header">
      <div className="sc-heading">
        <span className="sc-mark" aria-hidden="true"><ShieldCheck size={18}/></span>
        <div><h2 id="stat-contrib-heading">Statutory contributions</h2><p>Maintain effective-dated PF and ESI rule records for your payroll setup. New rules are active when created.</p></div>
      </div>
      <div className="sc-tabs" role="tablist" aria-label="Contribution type">
        {(["pf", "esi"] as ContributionType[]).map(option => <button key={option} type="button" role="tab" aria-selected={type === option} onClick={() => {
          if (type !== option) {
            setType(option); setFormOpen(false); setEditingId(null); setFeedback(null); setAuditFor(null); setDeactivateId(null);
          }
        }}>{option.toUpperCase()}</button>)}
      </div>
    </div>

    <div className="sc-notice" role="note">
      <AlertCircle size={15} aria-hidden="true"/>
      <span>Check all values against current official notifications before saving. This screen does not calculate statutory deductions or contributions and does not provide legal advice.</span>
    </div>

    {feedback && <div className={`sc-feedback ${feedback.kind}`} role={feedback.kind === "error" ? "alert" : "status"}>{feedback.text}</div>}

    {formOpen && <form className="sc-form" onSubmit={event => void saveRule(event)}>
      <div className="sc-form-head"><div><h3>{editingId ? `Edit ${type.toUpperCase()} rule` : `Add ${type.toUpperCase()} rule`}</h3><p>Enter values as specified by the applicable official notification.</p></div>
        <button className="icon-button" type="button" aria-label="Close rule form" onClick={() => { setFormOpen(false); setEditingId(null); }}><X size={15}/></button>
      </div>
      {!editingId && <div className="sc-standard">
        <button type="button" className="secondary-button" onClick={() => setForm(standardRates[type].values)}>Fill standard {type.toUpperCase()} rates</button>
        <span>{standardRates[type].note} <a href={standardRates[type].source} target="_blank" rel="noreferrer">Source</a></span>
      </div>}
      <div className="sc-form-grid">
        <label>Wage ceiling <span className="sc-field-help">₹ a month. Leave blank if none applies.</span><input aria-label="Wage ceiling" type="number" min="0" step="any" inputMode="decimal" value={form.wage_ceiling} onChange={event => setForm({ ...form, wage_ceiling: event.target.value })} placeholder="Optional"/></label>
        <label>Employee rate (%) <span className="sc-field-help">Percentage of wages, for example {type === "pf" ? "12" : "0.75"}.</span><input aria-label="Employee rate" required type="number" min="0" step="any" inputMode="decimal" value={form.employee_rate} onChange={event => setForm({ ...form, employee_rate: event.target.value })} placeholder="Required"/></label>
        <label>Employer rate (%) <span className="sc-field-help">Total employer share of wages.</span><input aria-label="Employer rate" required type="number" min="0" step="any" inputMode="decimal" value={form.employer_rate} onChange={event => setForm({ ...form, employer_rate: event.target.value })} placeholder="Required"/></label>
        {type==="pf"&&<>
          <label>Employer EPF part (%) <span className="sc-field-help">Provident fund part of the employer share.</span><input aria-label="EPF split rate" type="number" min="0" max="100" step="any" inputMode="decimal" value={form.epf_rate} onChange={event => setForm({ ...form, epf_rate: event.target.value })} placeholder="Not configured"/></label>
          <label>Employer EPS part (%) <span className="sc-field-help">Pension part of the employer share.</span><input aria-label="EPS split rate" type="number" min="0" max="100" step="any" inputMode="decimal" value={form.eps_rate} onChange={event => setForm({ ...form, eps_rate: event.target.value })} placeholder="Not configured"/></label>
        </>}
        <label>Effective from<input aria-label="Effective from" required type="date" value={form.effective_from} onChange={event => setForm({ ...form, effective_from: event.target.value })}/></label>
        <label>Effective to <span className="sc-field-help">Optional; leave blank for an open-ended period.</span><input aria-label="Effective to" type="date" min={form.effective_from || undefined} value={form.effective_to} onChange={event => setForm({ ...form, effective_to: event.target.value })}/></label>
      </div>
      <div className="sc-form-foot"><p>Rates and wage ceiling are stored as entered. ZefoHR will not derive or apply statutory amounts from this configuration.</p>
        <div className="sc-form-buttons"><button type="button" disabled={busy} onClick={() => { setFormOpen(false); setEditingId(null); }}>Cancel</button><button className="sc-submit" type="submit" disabled={busy}><Save size={13}/>{busy ? "Saving…" : editingId ? "Save changes" : "Create active rule"}</button></div>
      </div>
    </form>}

    <div className="sc-toolbar">
      <p>{contributionName[type]} · {loading ? "Loading rules…" : `${rules.length} ${rules.length === 1 ? "rule" : "rules"}`}</p>
      <button type="button" className="primary-button" onClick={openCreate} disabled={busy || formOpen}><CirclePlus size={14}/>Add rule</button>
    </div>

    {loadError ? <div className="sc-error-state" role="alert"><span>{loadError}</span><button type="button" onClick={() => void loadRules()}><RefreshCw size={13}/>Retry</button></div> :
      loading ? <div className="sc-loading" aria-label="Loading contribution rules" aria-live="polite"><div className="sc-skeleton"/><div className="sc-skeleton"/></div> :
      rules.length === 0 ? <div className="sc-empty"><span className="sc-empty-icon"><CalendarDays size={17}/></span><h3>No {type.toUpperCase()} rules configured</h3><p>Start from the standard central rates and check them before saving, or enter your own values.</p><div className="sc-empty-actions"><button type="button" className="primary-button" onClick={openStandard} disabled={busy || formOpen}><CirclePlus size={14}/>Use standard {type.toUpperCase()} rates</button><button type="button" className="secondary-button" onClick={openCreate} disabled={busy || formOpen}>Enter my own</button></div></div> :
      <div className="sc-list">
        {rules.map(rule => <article className="sc-rule" key={rule.id}>
          <div className="sc-rule-main">
            <div className="sc-rule-title"><strong>{type.toUpperCase()} rule</strong><span className={`sc-badge ${rule.status}`}><i aria-hidden="true"/>{rule.status}</span></div>
            <div className="sc-stat"><span>Wage ceiling</span><strong>{rule.wage_ceiling === null || rule.wage_ceiling === "" ? "Not set" : rule.wage_ceiling}</strong></div>
            <div className="sc-stat"><span>Employee rate</span><strong>{rule.employee_rate}</strong></div>
            <div className="sc-stat"><span>Employer rate</span><strong>{rule.employer_rate}</strong></div>
            {type==="pf"&&<div className="sc-stat"><span>EPF / EPS split</span><strong>{rule.epf_rate??"Not set"} / {rule.eps_rate??"Not set"}</strong></div>}
            <div className="sc-period"><span>Effective period</span><strong>{dateLabel(rule.effective_from)} – {dateLabel(rule.effective_to)}</strong></div>
            <div className="sc-actions">
              {rule.status === "active" && <button type="button" onClick={() => openEdit(rule)} disabled={busy || formOpen} aria-label={`Edit active ${type.toUpperCase()} rule`}><Pencil size={12}/>Edit</button>}
              {rule.status === "active" && <button type="button" className="sc-deactivate" onClick={() => setDeactivateId(deactivateId === rule.id ? null : rule.id)} disabled={busy} aria-label={`Deactivate ${type.toUpperCase()} rule`}><Archive size={12}/>Deactivate</button>}
              <button type="button" onClick={() => void toggleAudit(rule.id)} aria-expanded={auditFor === rule.id} aria-label={`${auditFor === rule.id ? "Hide" : "View"} audit history`}><Activity size={12}/>Audit<ChevronDown size={12}/></button>
            </div>
          </div>
          {deactivateId === rule.id && <div className="sc-confirm" role="group" aria-label="Confirm deactivation"><span>Deactivate this rule? It will remain in the history and can no longer be edited.</span><div><button type="button" disabled={busy} onClick={() => setDeactivateId(null)}>Keep active</button><button type="button" disabled={busy} onClick={() => void deactivateRule(rule.id)}>{busy ? "Deactivating…" : "Confirm deactivation"}</button></div></div>}
          {auditFor === rule.id && <div className="sc-audit">
            <h3><Clock3 size={13}/>Audit history</h3>
            {auditLoading ? <div className="sc-no-audit" aria-live="polite">Loading audit history…</div> :
              auditError ? <div className="sc-error-state" role="alert"><span>{auditError}</span><button type="button" onClick={() => void loadAudit(rule.id)}><RefreshCw size={13}/>Retry</button></div> :
              auditEntries.length === 0 ? <p className="sc-no-audit">No audit entries are available for this rule.</p> :
              auditEntries.map(entry => <div className="sc-audit-entry" key={entry.id}>
                <div><small>When</small><strong>{new Date(entry.created_at).toLocaleString()}</strong></div>
                <div><small>Action · user</small><strong>{entry.action} · {entry.actor_user_id}</strong></div>
                <div><small>Changed fields</small><pre>{jsonLabel(entry.changed_fields)}</pre></div>
                <div><small>Before → after</small><pre>{jsonLabel(entry.before_value)}{"\n→\n"}{jsonLabel(entry.after_value)}</pre></div>
              </div>)}
          </div>}
        </article>)}
       </div>}
    <PublishedRuleReferences/>
  </section>;
}
