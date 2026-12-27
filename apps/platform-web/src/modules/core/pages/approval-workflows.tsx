import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Check, Pencil, Play } from "lucide-react";
import { Link } from "wouter";
import { LoadingState } from "../../../components/ui";
import { api } from "../../../lib/api";
import { useSession } from "../../../lib/session";
import "../components/admin-dashboard.css";
import "./approval-workflows.css";

type ModuleCode = "leave" | "attendance" | "on_duty" | "reimbursement" | "loan" | "resignation" | "transfer" | "payroll";
type Approver = "reporting_manager" | "skip_level" | "hr_business_partner" | "department_head" | "role" | "user";
type ConditionField = "always" | "days" | "amount" | "grade";
type Operator = "gt" | "gte" | "eq" | "lte" | "lt";
type Step = {
  step: number;
  approver_type: Approver;
  approver_reference: string;
  condition_field: ConditionField;
  condition_operator: Operator;
  condition_value: string;
  remind_daily: boolean;
  auto_approve_no_reply: boolean;
};
type Draft = {
  code: string;
  name: string;
  module_code: ModuleCode;
  description: string;
  steps: Step[];
  escalation_after_days: number | null;
  allow_delegation: boolean;
  auto_approve_when_no_match: boolean;
  status: "draft" | "active" | "inactive";
};
type Workflow = Omit<Draft, "description" | "steps"> & {
  id: string;
  description: string | null;
  steps: Array<Partial<Omit<Step, "approver_reference" | "condition_operator" | "condition_value">> & {
    step: number;
    approver_type: Approver;
    approver_reference?: string | null;
    condition_operator?: Operator | null;
    condition_value?: string | null;
  }> | null;
};
type Panel = "workflow" | "test" | number;

const modules: Record<ModuleCode, { label: string; runs: string; trigger: string; request: string; done: string }> = {
  leave: { label: "Leave requests", runs: "Runs when an employee applies for leave", trigger: "Employee applies for leave", request: "leave", done: "Update balance, calendar and muster. Notify employee." },
  attendance: { label: "Missed punches", runs: "Runs when an employee asks to correct a missed punch", trigger: "Employee requests a correction", request: "the correction", done: "Update attendance and muster. Notify employee." },
  on_duty: { label: "On-duty requests", runs: "Runs when an employee applies for on-duty", trigger: "Employee applies for on-duty", request: "on-duty", done: "Update attendance and muster. Notify employee." },
  reimbursement: { label: "Claims", runs: "Runs when an employee submits a claim", trigger: "Employee submits a claim", request: "the claim", done: "Send the claim for payment. Notify employee." },
  loan: { label: "Loan requests", runs: "Runs when an employee applies for a loan", trigger: "Employee applies for a loan", request: "the loan", done: "Set up the loan. Notify employee." },
  resignation: { label: "HR process", runs: "Runs when an employee resigns", trigger: "Employee submits a resignation", request: "the request", done: "Start offboarding. Notify employee." },
  transfer: { label: "Transfer requests", runs: "Runs when a transfer is requested", trigger: "Transfer is requested", request: "the request", done: "Update the employee record. Notify employee." },
  payroll: { label: "Payroll run", runs: "Runs when a payroll run is sent for approval", trigger: "Payroll run is sent for approval", request: "the run", done: "Approve the payroll run. Notify the payroll team." },
};
const moduleOrder: ModuleCode[] = ["leave", "attendance", "on_duty", "reimbursement", "loan", "resignation", "transfer", "payroll"];
const approvers: Record<Approver, string> = {
  reporting_manager: "Reporting manager", skip_level: "Skip-level manager", hr_business_partner: "HR business partner",
  department_head: "Department head", role: "Role", user: "Specific user",
};
const roles: Record<string, string> = { hr_admin: "HR admin", payroll_admin: "Payroll admin", admin: "Admin", owner: "Owner", manager: "Manager" };
const appliesTo: Record<ConditionField, string> = { always: "All employees", days: "By number of days", amount: "By amount", grade: "By employee grade" };
const operators: Record<Operator, string> = { gt: "more than", gte: "at least", eq: "exactly", lte: "at most", lt: "less than" };
const statuses = { draft: "Draft", active: "Active", inactive: "Inactive" } as const;
const escalationDays = [1, 2, 3, 5, 7, 14];
const MAX_STEPS = 8;

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const newStep = (step: number, patch: Partial<Step> = {}): Step => ({
  step, approver_type: "reporting_manager", approver_reference: "", condition_field: "always",
  condition_operator: "gt", condition_value: "", remind_daily: false, auto_approve_no_reply: false, ...patch,
});
const newDraft = (patch: Partial<Draft> = {}): Draft => ({
  code: "", name: "", module_code: "leave", description: "", steps: [newStep(1)], escalation_after_days: 2,
  allow_delegation: false, auto_approve_when_no_match: false, status: "draft", ...patch,
});
const toDraft = (item: Workflow): Draft => ({
  code: item.code, name: item.name, module_code: item.module_code, description: item.description ?? "",
  steps: (item.steps ?? []).map((step, index) => ({
    step: index + 1, approver_type: step.approver_type, approver_reference: step.approver_reference ?? "",
    condition_field: step.condition_field ?? "always", condition_operator: step.condition_operator ?? "gt",
    condition_value: step.condition_value ?? "", remind_daily: step.remind_daily ?? false,
    auto_approve_no_reply: step.auto_approve_no_reply ?? false,
  })),
  escalation_after_days: item.escalation_after_days, allow_delegation: item.allow_delegation,
  auto_approve_when_no_match: item.auto_approve_when_no_match, status: item.status,
});
const toBody = (draft: Draft) => ({
  ...draft, name: draft.name.trim(), description: draft.description.trim() || null,
  steps: draft.steps.map((step) => {
    const always = step.condition_field === "always";
    return {
      ...step,
      approver_reference: ["role", "user"].includes(step.approver_type) ? step.approver_reference.trim() : null,
      condition_operator: always ? null : step.condition_operator,
      condition_value: always ? null : step.condition_value.trim(),
      auto_approve_no_reply: step.auto_approve_no_reply && draft.escalation_after_days !== null,
    };
  }),
});
const starters: Draft[] = [
  newDraft({ code: "LEAVE_APPROVAL", name: "Leave approval", allow_delegation: true, steps: [
    newStep(1, { remind_daily: true }),
    newStep(2, { approver_type: "role", approver_reference: "hr_admin", condition_field: "days", condition_value: "3" }),
  ] }),
  newDraft({ code: "ATTENDANCE_REGULARIZATION", name: "Attendance regularization", module_code: "attendance" }),
  newDraft({ code: "EXPENSE_CLAIMS", name: "Expense claims", module_code: "reimbursement", steps: [
    newStep(1), newStep(2, { approver_type: "department_head" }),
    newStep(3, { approver_type: "role", approver_reference: "payroll_admin" }),
  ] }),
  newDraft({ code: "PAYROLL_APPROVAL", name: "Payroll approval", module_code: "payroll", steps: [
    newStep(1, { approver_type: "role", approver_reference: "hr_admin" }),
    newStep(2, { approver_type: "role", approver_reference: "owner" }),
  ] }),
];

/** Codes are not shown on this screen, so a unique one is made from the name. */
const codeFor = (draft: Draft, items: Workflow[]) => {
  const slug = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  const base = (slug(draft.name).length >= 2 ? slug(draft.name) : `${draft.module_code.toUpperCase()}_WORKFLOW`).slice(0, 36);
  const used = new Set(items.map((item) => item.code));
  let code = base;
  for (let next = 2; used.has(code); next++) code = `${base}_${next}`;
  return code;
};
const approverName = (step: Step) => step.approver_type === "role"
  ? roles[step.approver_reference] ?? (step.approver_reference || "Role")
  : step.approver_type === "user" ? step.approver_reference || "Specific user" : approvers[step.approver_type];
const stepNote = (draft: Draft, index: number) => {
  const step = draft.steps[index]!;
  const wait = draft.escalation_after_days;
  const notes = step.approver_type === "role" ? [`Any one of the ${approverName(step)} group`] : [];
  if (wait && step.auto_approve_no_reply) notes.push(`If no reply in ${plural(wait, "day")}, approve automatically`);
  else if (wait && index < draft.steps.length - 1) notes.push(`If no reply in ${plural(wait, "day")}, send to the next level`);
  return notes.join(" · ") || (index === draft.steps.length - 1 ? "Final approval" : "Then goes to the next level");
};
const conditionNote = (draft: Draft, step: Step) => {
  const value = step.condition_value.trim() || "…";
  const rule = step.condition_field === "grade" ? `employee grade is ${step.condition_operator === "eq" ? "" : `${operators[step.condition_operator]} `}${value}`
    : step.condition_field === "amount" ? `amount is ${operators[step.condition_operator]} ₹${Number(value) ? Number(value).toLocaleString("en-IN") : value}`
    : `${modules[draft.module_code].request} is ${operators[step.condition_operator]} ${value} ${value === "1" ? "day" : "days"}`;
  return `If ${rule}, add step ${step.step}`;
};
const applies = (step: Step, answers: Record<string, string>) => {
  if (step.condition_field === "always") return true;
  const given = (answers[step.condition_field] ?? "").trim();
  const wanted = step.condition_value.trim();
  if (step.condition_operator === "eq" && step.condition_field === "grade") return given.toLowerCase() === wanted.toLowerCase();
  const left = Number(given), right = Number(wanted);
  if (!given || !wanted || Number.isNaN(left) || Number.isNaN(right)) return false;
  return { gt: left > right, gte: left >= right, eq: left === right, lte: left <= right, lt: left < right }[step.condition_operator];
};
/** The first thing to fix before saving, and the panel where it is fixed. */
const problemIn = (draft: Draft): { panel: Panel; message: string } | null => {
  if (!draft.name.trim()) return { panel: "workflow", message: "Enter a workflow name." };
  if (!draft.steps.length) return { panel: "workflow", message: "Add at least one approval step." };
  for (const [index, step] of draft.steps.entries()) {
    if (["role", "user"].includes(step.approver_type) && !step.approver_reference.trim())
      return { panel: index, message: `Step ${index + 1}: choose who approves.` };
    if (step.condition_field === "always") continue;
    const value = step.condition_value.trim();
    if (!value) return { panel: index, message: `Step ${index + 1}: enter the value for the condition.` };
    if (step.condition_field !== "grade" && !(Number(value) >= 0))
      return { panel: index, message: `Step ${index + 1}: the condition value must be a number.` };
  }
  return null;
};
const messageOf = (problem: unknown, fallback: string) => problem instanceof Error ? problem.message : fallback;

function Toggle({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled: boolean; onChange: (value: boolean) => void }) {
  return <label className="wf-toggle">
    <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
    <i aria-hidden="true" /><span>{label}</span>
  </label>;
}

export function ApprovalWorkflowsPage({ embedded = false }: { embedded?: boolean }) {
  const { user } = useSession();
  const canCreate = Boolean(user?.permissionCodes?.includes("hrms.masters.create"));
  const canEdit = Boolean(user?.permissionCodes?.includes("hrms.masters.edit"));
  const [items, setItems] = useState<Workflow[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [saved, setSaved] = useState<Draft | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [panel, setPanel] = useState<Panel>(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const sorted = useMemo(() => [...items].sort((a, b) =>
    moduleOrder.indexOf(a.module_code) - moduleOrder.indexOf(b.module_code) || a.name.localeCompare(b.name)), [items]);
  const isNew = draft !== null && openId === null;
  const locked = busy || !(isNew ? canCreate : canEdit);
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(saved);

  const show = (id: string | null, next: Draft | null, nextPanel: Panel) => {
    setOpenId(id); setDraft(next); setSaved(next); setPanel(nextPanel); setAnswers({}); setError("");
  };
  const load = useCallback(async () => {
    setLoading(true); setLoadError("");
    try {
      const list = (await api<{ items: Workflow[] }>("/hrms/approval-workflows")).items;
      setItems(list);
      const first = [...list].sort((a, b) =>
        moduleOrder.indexOf(a.module_code) - moduleOrder.indexOf(b.module_code) || a.name.localeCompare(b.name))[0];
      show(first?.id ?? null, first ? toDraft(first) : null, 0);
    } catch (problem) { setLoadError(messageOf(problem, "Could not load workflows.")); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const mayLeave = () => !dirty || window.confirm("Discard unsaved changes to this workflow?");
  const open = (item: Workflow) => {
    if (item.id === openId || !mayLeave()) return;
    setNotice(""); show(item.id, toDraft(item), 0);
  };
  const startNew = () => {
    if (!mayLeave()) return;
    setNotice(""); show(null, newDraft(), "workflow");
  };
  const cancelNew = () => {
    if (!mayLeave()) return;
    const first = sorted[0];
    show(first?.id ?? null, first ? toDraft(first) : null, 0);
  };
  const patch = (change: Partial<Draft>) => { setError(""); setNotice(""); setDraft((current) => current && { ...current, ...change }); };
  const patchStep = (index: number, change: Partial<Step>) => {
    setNotice(""); setError("");
    setDraft((current) => current && { ...current, steps: current.steps.map((step, at) => at === index ? { ...step, ...change } : step) });
  };
  const addStep = () => {
    if (!draft) return;
    patch({ steps: [...draft.steps, newStep(draft.steps.length + 1)] });
    setPanel(draft.steps.length);
  };
  const removeStep = (index: number) => {
    if (!draft) return;
    patch({ steps: draft.steps.filter((_, at) => at !== index).map((step, at) => ({ ...step, step: at + 1 })) });
    setPanel(Math.max(0, index - 1));
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft || locked) return;
    setNotice(""); setError("");
    const problem = problemIn(draft);
    if (problem) { setError(problem.message); setPanel(problem.panel); return; }
    setBusy(true); setError("");
    try {
      const body = toBody(isNew ? { ...draft, code: codeFor(draft, items) } : draft);
      const result = await api<Workflow>(openId ? `/hrms/approval-workflows/${openId}` : "/hrms/approval-workflows", {
        method: openId ? "PATCH" : "POST", body: JSON.stringify(body),
      });
      setItems((current) => openId ? current.map((item) => item.id === result.id ? result : item) : [...current, result]);
      show(result.id, toDraft(result), typeof panel === "number" ? panel : 0);
      setNotice(`${result.name} saved.`);
    } catch (problem) { setError(messageOf(problem, "Could not save this workflow.")); }
    finally { setBusy(false); }
  };
  const addStarters = async () => {
    setBusy(true); setError(""); setNotice("");
    try {
      for (const starter of starters) await api<Workflow>("/hrms/approval-workflows", { method: "POST", body: JSON.stringify(toBody(starter)) });
      await load();
      setNotice("Starter workflows added as drafts. Check each one, then set it to Active.");
    } catch (problem) {
      await load();
      setError(messageOf(problem, "Could not add the starter workflows."));
    } finally { setBusy(false); }
  };

  const testing = panel === "test";
  const step = typeof panel === "number" ? draft?.steps[panel] : undefined;
  const testFields = (["days", "amount", "grade"] as const).filter((field) => draft?.steps.some((item) => item.condition_field === field));
  const answered = testFields.every((field) => (answers[field] ?? "").trim());
  const route = testing && draft && answered ? draft.steps.filter((item) => applies(item, answers)) : null;
  const skipped = (item: Step) => route !== null && !route.includes(item) ? " is-skipped" : "";

  const settings = draft && <aside className="wf-settings" aria-label="Settings">
    {testing ? <>
      <h2>Test workflow</h2>
      <p className="wf-hint">See who would be asked to approve. Nothing is saved or sent.</p>
      {testFields.map((field) => <label key={field} className="wf-field"><span>{{ days: "Number of days", amount: "Amount (₹)", grade: "Employee grade" }[field]}</span>
        <input type={field === "grade" ? "text" : "number"} min={0} step="any" value={answers[field] ?? ""}
          onChange={(event) => setAnswers((current) => ({ ...current, [field]: event.target.value }))} />
      </label>)}
      <div className="wf-result" role="status">
        {route === null ? <p>Enter the request details to see the route.</p>
          : route.length ? <ol>{route.map((item) => <li key={item.step}>{approverName(item)}</li>)}</ol>
          : <p>{draft.auto_approve_when_no_match ? "No step applies. The request is approved automatically." : "No step applies, so nobody would be asked to approve. Add a step for all employees."}</p>}
      </div>
    </> : step && typeof panel === "number" ? <>
      <h2>Step {panel + 1} settings</h2>
      <label className="wf-field"><span>Approver type</span><select disabled={locked} value={step.approver_type}
        onChange={(event) => patchStep(panel, { approver_type: event.target.value as Approver, approver_reference: event.target.value === "role" ? "hr_admin" : "" })}>
        {Object.entries(approvers).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      {step.approver_type === "role" && <label className="wf-field"><span>Role</span><select disabled={locked} value={step.approver_reference}
        onChange={(event) => patchStep(panel, { approver_reference: event.target.value })}>
        {!roles[step.approver_reference] && <option value={step.approver_reference}>{step.approver_reference || "Choose a role"}</option>}
        {Object.entries(roles).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>}
      {step.approver_type === "user" && <label className="wf-field"><span>User name or email</span><input maxLength={160} disabled={locked}
        value={step.approver_reference} onChange={(event) => patchStep(panel, { approver_reference: event.target.value })} /></label>}
      <label className="wf-field"><span>Applies to</span><select disabled={locked} value={step.condition_field}
        onChange={(event) => patchStep(panel, { condition_field: event.target.value as ConditionField, condition_operator: event.target.value === "grade" ? "eq" : "gt", condition_value: "" })}>
        {Object.entries(appliesTo).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      {step.condition_field !== "always" && <div className="wf-pair">
        <label className="wf-field"><span>Condition</span><select disabled={locked} value={step.condition_operator}
          onChange={(event) => patchStep(panel, { condition_operator: event.target.value as Operator })}>
          {(Object.keys(operators) as Operator[]).filter((value) => step.condition_field !== "grade" || value === "eq" || value === step.condition_operator)
            .map((value) => <option key={value} value={value}>{operators[value]}</option>)}
        </select></label>
        <label className="wf-field"><span>{{ days: "Days", amount: "Amount (₹)", grade: "Grade" }[step.condition_field]}</span>
          <input maxLength={80} inputMode={step.condition_field === "grade" ? "text" : "decimal"} disabled={locked} value={step.condition_value}
            onChange={(event) => patchStep(panel, { condition_value: event.target.value })} /></label>
      </div>}
      <label className="wf-field"><span>Escalate after</span><select disabled={locked} value={draft.escalation_after_days ?? ""}
        onChange={(event) => patch({ escalation_after_days: event.target.value ? Number(event.target.value) : null })}>
        <option value="">Never</option>
        {[...new Set([...escalationDays, ...(draft.escalation_after_days ? [draft.escalation_after_days] : [])])].sort((a, b) => a - b)
          .map((days) => <option key={days} value={days}>{plural(days, "day")}</option>)}
      </select></label>
      <div className="wf-toggles">
        <Toggle label="Remind approver every day" checked={step.remind_daily} disabled={locked} onChange={(value) => patchStep(panel, { remind_daily: value })} />
        <Toggle label="Auto-approve if no reply" checked={step.auto_approve_no_reply && draft.escalation_after_days !== null}
          disabled={locked || draft.escalation_after_days === null} onChange={(value) => patchStep(panel, { auto_approve_no_reply: value })} />
        <Toggle label="Approver on leave: use delegate" checked={draft.allow_delegation} disabled={locked} onChange={(value) => patch({ allow_delegation: value })} />
      </div>
      {draft.steps.length > 1 && <p className="wf-hint">Escalation and delegate apply to every step.</p>}
      {!locked && draft.steps.length > 1 && <button type="button" className="wf-remove" onClick={() => removeStep(panel)}>Remove this step</button>}
    </> : <>
      <h2>Workflow settings</h2>
      <label className="wf-field"><span>Name</span><input maxLength={160} disabled={locked} autoFocus={isNew} value={draft.name} placeholder="For example, Leave approval"
        onChange={(event) => patch({ name: event.target.value })} /></label>
      <label className="wf-field"><span>Request type</span><select disabled={locked} value={draft.module_code}
        onChange={(event) => patch({ module_code: event.target.value as ModuleCode })}>
        {moduleOrder.map((value) => <option key={value} value={value}>{modules[value].label}</option>)}
      </select></label>
      <label className="wf-field"><span>Status</span><select disabled={locked} value={draft.status}
        onChange={(event) => patch({ status: event.target.value as Draft["status"] })}>
        {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <div className="wf-toggles">
        <Toggle label="Approve automatically when no step applies" checked={draft.auto_approve_when_no_match} disabled={locked}
          onChange={(value) => patch({ auto_approve_when_no_match: value })} />
      </div>
    </>}
    <div className="wf-foot">
      {error && <p className="wf-message is-error" role="alert">{error}</p>}
      {notice && <p className="wf-message is-saved" role="status">{notice}</p>}
      <p className="wf-message is-note">Requester can never approve their own request.</p>
      <div className="wf-actions">
        <button type="button" className="wf-button" onClick={() => setPanel(testing ? 0 : "test")}>{testing ? "Close test" : "Test"}</button>
        {(isNew ? canCreate : canEdit) && <button type="submit" className="wf-button is-primary" disabled={busy}>{busy ? "Saving…" : "Save workflow"}</button>}
      </div>
      {isNew && <button type="button" className="wf-remove" onClick={cancelNew}>Cancel new workflow</button>}
    </div>
  </aside>;

  const body = <div className="wf-root">
    <section className="wf-list" aria-label="Workflow list">
      <header><h1>Workflows</h1>{canCreate && <button type="button" className="wf-button is-primary" disabled={busy || loading || isNew} onClick={startNew}>New workflow</button>}</header>
      {isNew && <div className="wf-item is-active"><strong>{draft.name.trim() || "New workflow"}</strong><small>{modules[draft.module_code].label} · Not saved</small></div>}
      {sorted.map((item) => <button type="button" key={item.id} className={`wf-item${item.id === openId ? " is-active" : ""}`}
        aria-current={item.id === openId ? "true" : undefined} disabled={busy} onClick={() => open(item)}>
        <strong>{item.name}</strong>
        <small>{[modules[item.module_code]?.label ?? item.module_code, plural(item.steps?.length ?? 0, "step"), statuses[item.status]].join(" · ")}</small>
      </button>)}
    </section>

    {draft ? <form className="wf-card" noValidate onSubmit={(event) => void save(event)}>
      <section className="wf-flow" aria-label="Approval flow">
        <header>
          <div><h2>{draft.name.trim() || "New workflow"}
            {!locked && <button type="button" className="wf-edit" aria-label="Edit name, request type and status" title="Edit name, request type and status" onClick={() => setPanel("workflow")}><Pencil size={13} /></button>}</h2>
            <p>{modules[draft.module_code].runs}</p></div>
          <span className={`wf-status is-${draft.status}`}>{statuses[draft.status]}</span>
        </header>
        <ol>
          <li><button type="button" className={`wf-node is-soft${panel === "workflow" ? " is-selected" : ""}`} onClick={() => setPanel("workflow")}>
            <i className="is-blue" aria-hidden="true"><Play size={11} fill="currentColor" /></i>
            <span><strong>Trigger</strong><small>{modules[draft.module_code].trigger} · all locations and departments</small></span>
          </button></li>
          {draft.steps.map((item, index) => [
            item.condition_field !== "always" && <li key={`condition-${index}`}><button type="button" className={`wf-node is-condition${skipped(item)}`} onClick={() => setPanel(index)}>
              <i className="is-amber" aria-hidden="true">?</i>
              <span><strong>Condition</strong><small>{conditionNote(draft, item)}</small></span>
            </button></li>,
            <li key={`step-${index}`}><button type="button" className={`wf-node${panel === index ? " is-selected" : ""}${skipped(item)}`} aria-pressed={panel === index} onClick={() => setPanel(index)}>
              <i className="is-navy" aria-hidden="true">{index + 1}</i>
              <span><strong>{approverName(item)} approves</strong><small>{skipped(item) ? "Skipped for this test" : stepNote(draft, index)}</small></span>
            </button></li>,
          ])}
          <li><div className="wf-node is-soft">
            <i className="is-green" aria-hidden="true"><Check size={13} strokeWidth={3} /></i>
            <span><strong>Done</strong><small>{modules[draft.module_code].done}</small></span>
          </div></li>
        </ol>
        {!locked && <button type="button" className="wf-add" disabled={draft.steps.length >= MAX_STEPS} onClick={addStep}>
          {draft.steps.length >= MAX_STEPS ? `Up to ${MAX_STEPS} steps` : "Add step"}</button>}
      </section>
      {settings}
    </form> : <section className="wf-card is-empty">
      {loading ? <LoadingState label="Loading workflows…" /> : loadError ? <>
        <p className="wf-message is-error" role="alert">{loadError}</p>
        <button type="button" className="wf-button" onClick={() => void load()}>Try again</button>
      </> : <>
        <h2>No workflows yet</h2>
        <p>{canCreate ? "Create your own, or start with drafts for leave, attendance, expense claims and payroll." : "An administrator has not set up any workflows."}</p>
        {error && <p className="wf-message is-error" role="alert">{error}</p>}
        {canCreate && <div className="wf-actions">
          <button type="button" className="wf-button" disabled={busy} onClick={startNew}>New workflow</button>
          <button type="button" className="wf-button is-primary" disabled={busy} onClick={() => void addStarters()}>{busy ? "Adding…" : "Add starter workflows"}</button>
        </div>}
      </>}
    </section>}
  </div>;

  if (embedded) return body;
  return <section className="adm wf-page" aria-label="Workflows">
    <nav className="adm-subnav" aria-label="Admin pages">
      <Link href="/">Admin dashboard</Link>
      <Link href="/team">Users and roles</Link>
      <Link href="/company-setup">Company setup</Link>
      <Link href="/locations?setupReturn=locations&create=1">Locations</Link>
      <Link href="/masters/approval-workflows" aria-current="page">Workflows</Link>
      <Link href="/settings/more">Settings</Link>
    </nav>
    <div className="adm-body">{body}</div>
  </section>;
}
