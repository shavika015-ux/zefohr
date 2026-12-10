import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Archive, ClipboardList, Clock3, Edit3, RotateCcw } from "lucide-react";
import { Link } from "wouter";
import { api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";

type WorkSettings = {
  half_day_hours: number | string;
  full_day_hours: number | string;
  late_marks_to_half_day: number;
  late_mark_period_days: number;
  early_exit_grace_minutes: number;
  early_exit_marks_to_half_day: number;
  absent_below_hours: number | string | null;
  missed_punch_action: "review" | "absent";
  overtime_enabled: boolean;
  overtime_weekday_multiplier: number | string | null;
  overtime_weekend_multiplier: number | string | null;
  overtime_holiday_multiplier: number | string | null;
  overtime_max_hours_month: number | string | null;
  overtime_approval_required: boolean;
};
type PolicyGroup = { id: string; code: string; name: string };
type AttendancePolicy = {
  id: string; code: string; name: string; employee_types: string[]; grade_ids: string[];
  location_ids: string[]; status: "active" | "inactive"; archived_at: string | null;
  half_day_hours: number | string; full_day_hours: number | string;
  late_marks_to_half_day: number; late_mark_period_days: number;
  early_exit_grace_minutes: number; early_exit_marks_to_half_day: number;
  absent_below_hours: number | string | null; missed_punch_action: "review" | "absent";
  created_at: string; updated_at: string;
};
type OvertimePolicy = {
  id: string; code: string; name: string; employee_types: string[]; grade_ids: string[];
  location_ids: string[]; status: "active" | "inactive"; archived_at: string | null;
  overtime_enabled: boolean; overtime_weekday_multiplier: number | string | null;
  overtime_weekend_multiplier: number | string | null; overtime_holiday_multiplier: number | string | null;
  overtime_max_hours_month: number | string | null; overtime_approval_required: boolean;
  created_at: string; updated_at: string;
};
type PolicyAudit = {
  id: string; action: string; actor_user_id: string; changed_fields: string[];
  before_value: unknown; after_value: unknown; created_at: string;
};
type PolicyData = {
  ready: boolean;
  attendance_policies: AttendancePolicy[];
  overtime_policies: OvertimePolicy[];
  grades: PolicyGroup[];
  locations: PolicyGroup[];
};
type AttendanceForm = Omit<AttendancePolicy, "id" | "archived_at" | "created_at" | "updated_at">;
type OvertimeForm = Omit<OvertimePolicy, "id" | "archived_at" | "created_at" | "updated_at">;
type PolicyTab = "attendance" | "overtime";

const employmentTypes = [
  { value: "full_time", label: "Full-time" },
  { value: "part_time", label: "Part-time" },
  { value: "contractor", label: "Contractor" },
  { value: "intern", label: "Intern" },
];
const emptyAttendance = (settings?: WorkSettings): AttendanceForm => ({
  code: "", name: "", employee_types: [], grade_ids: [], location_ids: [], status: "active",
  half_day_hours: Number(settings?.half_day_hours ?? 4),
  full_day_hours: Number(settings?.full_day_hours ?? 8),
  late_marks_to_half_day: Number(settings?.late_marks_to_half_day ?? 0),
  late_mark_period_days: Number(settings?.late_mark_period_days ?? 30),
  early_exit_grace_minutes: Number(settings?.early_exit_grace_minutes ?? 0),
  early_exit_marks_to_half_day: Number(settings?.early_exit_marks_to_half_day ?? 0),
  absent_below_hours: settings?.absent_below_hours == null ? null : Number(settings.absent_below_hours),
  missed_punch_action: settings?.missed_punch_action ?? "review",
});
const emptyOvertime = (settings?: WorkSettings): OvertimeForm => ({
  code: "", name: "", employee_types: [], grade_ids: [], location_ids: [], status: "active",
  overtime_enabled: settings?.overtime_enabled ?? false,
  overtime_weekday_multiplier: settings?.overtime_weekday_multiplier == null ? null : Number(settings.overtime_weekday_multiplier),
  overtime_weekend_multiplier: settings?.overtime_weekend_multiplier == null ? null : Number(settings.overtime_weekend_multiplier),
  overtime_holiday_multiplier: settings?.overtime_holiday_multiplier == null ? null : Number(settings.overtime_holiday_multiplier),
  overtime_max_hours_month: settings?.overtime_max_hours_month == null ? null : Number(settings.overtime_max_hours_month),
  overtime_approval_required: settings?.overtime_approval_required ?? true,
});
const displayEmploymentType = (value: string) =>
  employmentTypes.find((option) => option.value === value)?.label ?? value;

export function AttendancePoliciesPage() {
  const [tab, setTab] = useState<PolicyTab>("attendance");
  const [data, setData] = useState<PolicyData | null>(null);
  const [settings, setSettings] = useState<WorkSettings>();
  const [attendanceForm, setAttendanceForm] = useState<AttendanceForm>(emptyAttendance());
  const [overtimeForm, setOvertimeForm] = useState<OvertimeForm>(emptyOvertime());
  const [editing, setEditing] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [auditPolicy, setAuditPolicy] = useState<{ id: string; type: PolicyTab } | null>(null);
  const [auditItems, setAuditItems] = useState<PolicyAudit[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const [policyData, workSchedule] = await Promise.all([
        api<PolicyData>("/hrms/work-schedule/policies"),
        api<{ settings: WorkSettings }>("/hrms/work-schedule"),
      ]);
      setData(policyData);
      setSettings(workSchedule.settings);
      setAttendanceForm((current) =>
        current.code || current.name ? current : emptyAttendance(workSchedule.settings));
      setOvertimeForm((current) =>
        current.code || current.name ? current : emptyOvertime(workSchedule.settings));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load Attendance policies.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const policies = tab === "attendance" ? data?.attendance_policies ?? [] : data?.overtime_policies ?? [];
  const gradeNames = useMemo(() => new Map((data?.grades ?? []).map((grade) => [grade.id, grade.name])), [data?.grades]);
  const locationNames = useMemo(() => new Map((data?.locations ?? []).map((location) => [location.id, location.name])), [data?.locations]);
  const currentForm = tab === "attendance" ? attendanceForm : overtimeForm;

  const resetForm = () => {
    setAttendanceForm(emptyAttendance(settings));
    setOvertimeForm(emptyOvertime(settings));
    setEditing(null);
    setError("");
  };

  const toggleScope = (field: "employee_types" | "grade_ids" | "location_ids", value: string) => {
    const update = (form: AttendanceForm | OvertimeForm) => ({
      ...form,
      [field]: form[field].includes(value)
        ? form[field].filter((item) => item !== value)
        : [...form[field], value],
    });
    if (tab === "attendance") setAttendanceForm((form) => update(form) as AttendanceForm);
    else setOvertimeForm((form) => update(form) as OvertimeForm);
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const route = `/hrms/work-schedule/policies/${tab}`;
      if (tab === "attendance") {
        const payload = {
          ...attendanceForm,
          half_day_hours: Number(attendanceForm.half_day_hours),
          full_day_hours: Number(attendanceForm.full_day_hours),
          absent_below_hours: attendanceForm.absent_below_hours == null
            ? null : Number(attendanceForm.absent_below_hours),
        };
        await api(editing ? `${route}/${editing}` : route, {
          method: editing ? "PATCH" : "POST", body: JSON.stringify(payload),
        });
      } else {
        const payload = {
          code: overtimeForm.code,
          name: overtimeForm.name,
          employee_types: overtimeForm.employee_types,
          grade_ids: overtimeForm.grade_ids,
          location_ids: overtimeForm.location_ids,
          status: overtimeForm.status,
          enabled: overtimeForm.overtime_enabled,
          weekday_multiplier: overtimeForm.overtime_weekday_multiplier == null ? null : Number(overtimeForm.overtime_weekday_multiplier),
          weekend_multiplier: overtimeForm.overtime_weekend_multiplier == null ? null : Number(overtimeForm.overtime_weekend_multiplier),
          holiday_multiplier: overtimeForm.overtime_holiday_multiplier == null ? null : Number(overtimeForm.overtime_holiday_multiplier),
          maximum_hours_per_month: overtimeForm.overtime_max_hours_month == null ? null : Number(overtimeForm.overtime_max_hours_month),
          approval_required: overtimeForm.overtime_approval_required,
        };
        await api(editing ? `${route}/${editing}` : route, {
          method: editing ? "PATCH" : "POST", body: JSON.stringify(payload),
        });
      }
      setNotice(`${tab === "attendance" ? "Attendance" : "Overtime"} policy ${editing ? "updated" : "created"}.`);
      resetForm();
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save this policy.");
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (policy: AttendancePolicy | OvertimePolicy) => {
    setEditing(policy.id);
    setError("");
    setNotice("");
    if ("half_day_hours" in policy) {
      setTab("attendance");
      setAttendanceForm({
        code: policy.code, name: policy.name, employee_types: policy.employee_types,
        grade_ids: policy.grade_ids, location_ids: policy.location_ids, status: policy.status,
        half_day_hours: Number(policy.half_day_hours), full_day_hours: Number(policy.full_day_hours),
        late_marks_to_half_day: policy.late_marks_to_half_day,
        late_mark_period_days: policy.late_mark_period_days,
        early_exit_grace_minutes: policy.early_exit_grace_minutes,
        early_exit_marks_to_half_day: policy.early_exit_marks_to_half_day,
        absent_below_hours: policy.absent_below_hours == null ? null : Number(policy.absent_below_hours),
        missed_punch_action: policy.missed_punch_action,
      });
    } else {
      setTab("overtime");
      setOvertimeForm({
        code: policy.code, name: policy.name, employee_types: policy.employee_types,
        grade_ids: policy.grade_ids, location_ids: policy.location_ids, status: policy.status,
        overtime_enabled: policy.overtime_enabled,
        overtime_weekday_multiplier: policy.overtime_weekday_multiplier == null ? null : Number(policy.overtime_weekday_multiplier),
        overtime_weekend_multiplier: policy.overtime_weekend_multiplier == null ? null : Number(policy.overtime_weekend_multiplier),
        overtime_holiday_multiplier: policy.overtime_holiday_multiplier == null ? null : Number(policy.overtime_holiday_multiplier),
        overtime_max_hours_month: policy.overtime_max_hours_month == null ? null : Number(policy.overtime_max_hours_month),
        overtime_approval_required: policy.overtime_approval_required,
      });
    }
  };

  const changeArchive = async (policy: AttendancePolicy | OvertimePolicy) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const type = "half_day_hours" in policy ? "attendance" : "overtime";
      await api(`/hrms/work-schedule/policies/${type}/${policy.id}/${policy.archived_at ? "restore" : "archive"}`, {
        method: "POST",
      });
      setNotice(`${type === "attendance" ? "Attendance" : "Overtime"} policy ${policy.archived_at ? "restored" : "archived"}.`);
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not update this policy.");
    } finally {
      setBusy(false);
    }
  };

  const showAudit = async (policy: AttendancePolicy | OvertimePolicy) => {
    const type = "half_day_hours" in policy ? "attendance" : "overtime";
    try {
      const result = await api<{ items: PolicyAudit[] }>(`/hrms/work-schedule/policies/${type}/${policy.id}/audit`);
      setAuditPolicy({ id: policy.id, type });
      setAuditItems(result.items);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load policy history.");
    }
  };

  if (loading) return <LoadingState />;
  const renderScope = () => (
    <div className="policy-scope-grid hr-full-field">
      <fieldset className="schedule-days">
        <legend>Employee types</legend>
        <p>Leave all unchecked to apply to every employee type.</p>
        <div className="schedule-day-options">
          {employmentTypes.map((option) => <label key={option.value}>
            <input type="checkbox" checked={currentForm.employee_types.includes(option.value)} onChange={() => toggleScope("employee_types",option.value)} />
            <span>{option.label}</span>
          </label>)}
        </div>
      </fieldset>
      <fieldset className="schedule-days">
        <legend>Grades</legend>
        <p>Leave all unchecked to apply to every grade.</p>
        <div className="schedule-day-options">
          {(data?.grades ?? []).map((grade) => <label key={grade.id}>
            <input type="checkbox" checked={currentForm.grade_ids.includes(grade.id)} onChange={() => toggleScope("grade_ids",grade.id)} />
            <span>{grade.name}</span>
          </label>)}
          {!data?.grades.length && <span className="muted-copy">Create active grades first, or leave this unfiltered.</span>}
        </div>
      </fieldset>
      <fieldset className="schedule-days">
        <legend>Locations</legend>
        <p>Leave all unchecked to apply to every location.</p>
        <div className="schedule-day-options">
          {(data?.locations ?? []).map((location) => <label key={location.id}>
            <input type="checkbox" checked={currentForm.location_ids.includes(location.id)} onChange={() => toggleScope("location_ids",location.id)} />
            <span>{location.name}</span>
          </label>)}
          {!data?.locations.length && <span className="muted-copy">Create active locations first, or leave this unfiltered.</span>}
        </div>
      </fieldset>
    </div>
  );

  return <>
    <PageHeading
      title="Attendance policies"
      description="Create reusable Attendance and Overtime rules for employee groups."
      action={<Link className="secondary-button compact-button" href="/work-schedule">Work schedule</Link>}
    />
    {error && <section className="state-panel"><h2>Could not complete that action</h2><p>{error}</p></section>}
    {notice && <section className="schedule-note"><strong>{notice}</strong></section>}
    {!data?.ready
      ? <section className="panel schedule-note"><div className="module-icon blue"><Clock3 size={18} /></div>
        <div><strong>Policy masters are waiting for migration 031</strong>
          <p>The migration adds tenant-scoped policies and audit history. Existing work schedule rules remain active until the migration is approved and applied.</p>
        </div></section>
      : <>
        <div className="attendance-policy-tabs" role="tablist" aria-label="Policy type">
          <button type="button" role="tab" aria-selected={tab === "attendance"} className={tab === "attendance" ? "is-active" : ""} onClick={() => { resetForm(); setTab("attendance"); }}>
            Attendance policies
          </button>
          <button type="button" role="tab" aria-selected={tab === "overtime"} className={tab === "overtime" ? "is-active" : ""} onClick={() => { resetForm(); setTab("overtime"); }}>
            Overtime policies
          </button>
        </div>
        <section className="panel schedule-form">
          <div className="section-heading"><div>
            <h2>{editing ? "Edit" : "Create"} {tab === "attendance" ? "Attendance" : "Overtime"} policy</h2>
            <p>More specific policies take precedence over broad policies. Equal-priority overlaps are rejected.</p>
          </div><ClipboardList size={20} /></div>
          <form className="hr-form-grid" onSubmit={(event) => void save(event)}>
            <label>Policy code<input required maxLength={40} value={currentForm.code} onChange={(event) => tab === "attendance"
              ? setAttendanceForm({ ...attendanceForm, code: event.target.value.toUpperCase() })
              : setOvertimeForm({ ...overtimeForm, code: event.target.value.toUpperCase() })} placeholder="e.g. OFFICE-STAFF" /></label>
            <label>Policy name<input required maxLength={120} value={currentForm.name} onChange={(event) => tab === "attendance"
              ? setAttendanceForm({ ...attendanceForm, name: event.target.value })
              : setOvertimeForm({ ...overtimeForm, name: event.target.value })} placeholder="e.g. Standard office policy" /></label>
            <label>Status<select value={currentForm.status} onChange={(event) => tab === "attendance"
              ? setAttendanceForm({ ...attendanceForm, status: event.target.value as AttendanceForm["status"] })
              : setOvertimeForm({ ...overtimeForm, status: event.target.value as OvertimeForm["status"] })}>
              <option value="active">Active</option><option value="inactive">Inactive</option>
            </select></label>
            {tab === "attendance" ? <>
              <label>Half-day threshold (hours)<input required type="number" min="0.5" max="12" step="0.25" value={attendanceForm.half_day_hours} onChange={(event) => setAttendanceForm({ ...attendanceForm, half_day_hours: Number(event.target.value) })} /></label>
              <label>Full-day threshold (hours)<input required type="number" min="1" max="24" step="0.25" value={attendanceForm.full_day_hours} onChange={(event) => setAttendanceForm({ ...attendanceForm, full_day_hours: Number(event.target.value) })} /></label>
              <label>Late marks that trigger half-day<input required type="number" min="0" max="31" step="1" value={attendanceForm.late_marks_to_half_day} onChange={(event) => setAttendanceForm({ ...attendanceForm, late_marks_to_half_day: Number(event.target.value) })} /></label>
              <label>Late-mark rolling window (days)<input required type="number" min="1" max="366" step="1" value={attendanceForm.late_mark_period_days} onChange={(event) => setAttendanceForm({ ...attendanceForm, late_mark_period_days: Number(event.target.value) })} /></label>
              <label>Early-exit grace (minutes)<input required type="number" min="0" max="240" step="1" value={attendanceForm.early_exit_grace_minutes} onChange={(event) => setAttendanceForm({ ...attendanceForm, early_exit_grace_minutes: Number(event.target.value) })} /></label>
              <label>Early exits that trigger half-day<input required type="number" min="0" max="31" step="1" value={attendanceForm.early_exit_marks_to_half_day} onChange={(event) => setAttendanceForm({ ...attendanceForm, early_exit_marks_to_half_day: Number(event.target.value) })} /></label>
              <label>Absent below hours<input type="number" min="0" max="24" step="0.25" value={attendanceForm.absent_below_hours ?? ""} onChange={(event) => setAttendanceForm({ ...attendanceForm, absent_below_hours: event.target.value === "" ? null : Number(event.target.value) })} placeholder="No separate threshold" /></label>
              <label>Missing punch<select value={attendanceForm.missed_punch_action} onChange={(event) => setAttendanceForm({ ...attendanceForm, missed_punch_action: event.target.value as AttendanceForm["missed_punch_action"] })}>
                <option value="review">Flag for review</option><option value="absent">Mark absent</option>
              </select></label>
            </> : <>
              <label className="policy-checkbox-field"><input type="checkbox" checked={overtimeForm.overtime_enabled} onChange={(event) => setOvertimeForm({ ...overtimeForm, overtime_enabled: event.target.checked })} />Allow overtime requests for this group</label>
              <label className="policy-checkbox-field"><input type="checkbox" checked={overtimeForm.overtime_approval_required} onChange={(event) => setOvertimeForm({ ...overtimeForm, overtime_approval_required: event.target.checked })} />Require manager approval</label>
              <label>Weekday multiplier<input type="number" min="0.5" max="10" step="0.05" value={overtimeForm.overtime_weekday_multiplier ?? ""} onChange={(event) => setOvertimeForm({ ...overtimeForm, overtime_weekday_multiplier: event.target.value === "" ? null : Number(event.target.value) })} /></label>
              <label>Weekend multiplier<input type="number" min="0.5" max="10" step="0.05" value={overtimeForm.overtime_weekend_multiplier ?? ""} onChange={(event) => setOvertimeForm({ ...overtimeForm, overtime_weekend_multiplier: event.target.value === "" ? null : Number(event.target.value) })} /></label>
              <label>Holiday multiplier<input type="number" min="0.5" max="10" step="0.05" value={overtimeForm.overtime_holiday_multiplier ?? ""} onChange={(event) => setOvertimeForm({ ...overtimeForm, overtime_holiday_multiplier: event.target.value === "" ? null : Number(event.target.value) })} /></label>
              <label>Monthly hour cap<input type="number" min="0.5" max="744" step="0.5" value={overtimeForm.overtime_max_hours_month ?? ""} onChange={(event) => setOvertimeForm({ ...overtimeForm, overtime_max_hours_month: event.target.value === "" ? null : Number(event.target.value) })} placeholder="No cap" /></label>
              <p className="hr-full-field policy-helper">Multipliers are stored for payroll setup. If approval is turned off, eligible overtime requests are automatically approved when submitted.</p>
            </>}
            {renderScope()}
            <div className="hr-form-actions">
              <button className="primary-button" disabled={busy}>{editing ? "Save policy" : "Create policy"}</button>
              {editing && <button type="button" className="secondary-button" onClick={resetForm}>Cancel edit</button>}
            </div>
          </form>
        </section>
        <section className="panel schedule-list-panel">
          <div className="section-heading">
            <div><h2>{tab === "attendance" ? "Attendance" : "Overtime"} policies</h2>
              <p>{policies.filter((policy) => !policy.archived_at && policy.status === "active").length} active policies</p>
            </div>
            <button className="secondary-button compact-button" type="button" onClick={() => setShowArchived(!showArchived)}>{showArchived ? "Hide archived" : "Show archived"}</button>
          </div>
          {!policies.filter((policy) => showArchived || !policy.archived_at).length
            ? <EmptyState title={`No ${tab} policies yet`}>Create an active policy and assign it to employee groups.</EmptyState>
            : <div className="schedule-list">{policies.filter((policy) => showArchived || !policy.archived_at).map((policy) => {
              const types = policy.employee_types.length ? policy.employee_types.map(displayEmploymentType).join(", ") : "all employee types";
              const grades = policy.grade_ids.length ? policy.grade_ids.map((id) => gradeNames.get(id) ?? "Unknown grade").join(", ") : "all grades";
              const locations = policy.location_ids.length ? policy.location_ids.map((id) => locationNames.get(id) ?? "Unknown location").join(", ") : "all locations";
              const isAttendance = "half_day_hours" in policy;
              const summary = isAttendance
                ? `${policy.half_day_hours}h half-day · ${policy.full_day_hours}h full-day · late ${policy.late_marks_to_half_day} in ${policy.late_mark_period_days} days · early-exit ${policy.early_exit_marks_to_half_day}`
                : `${policy.overtime_enabled ? "Enabled" : "Disabled"} · weekday ${policy.overtime_weekday_multiplier ?? "—"}× · weekend ${policy.overtime_weekend_multiplier ?? "—"}× · holiday ${policy.overtime_holiday_multiplier ?? "—"}× · cap ${policy.overtime_max_hours_month ?? "none"}h/month · ${policy.overtime_approval_required ? "approval required" : "auto-approved"}`;
              return <article className={`schedule-item ${policy.archived_at ? "is-archived" : ""}`} key={policy.id}>
                <div className="schedule-item-icon"><Clock3 size={18} /></div>
                <div className="schedule-item-main"><strong>{policy.name} <span className="schedule-default-badge">{policy.status}</span></strong>
                  <small>{policy.code} · {summary} · for {types}, {grades}, {locations}{policy.archived_at ? " · Archived" : ""}</small>
                </div>
                {!policy.archived_at && <button className="secondary-button compact-button" type="button" disabled={busy} onClick={() => startEdit(policy)}><Edit3 size={14} />Edit</button>}
                <button className="secondary-button compact-button" type="button" disabled={busy} onClick={() => void changeArchive(policy)}>{policy.archived_at ? <RotateCcw size={14} /> : <Archive size={14} />}{policy.archived_at ? "Restore" : "Archive"}</button>
                <button className="secondary-button compact-button" type="button" onClick={() => void showAudit(policy)}><ClipboardList size={14} />History</button>
              </article>;
            })}</div>}
        </section>
        {auditPolicy && <section className="panel policy-audit-panel">
          <div className="section-heading"><div><h2>Policy history</h2><p>Saved changes for this policy.</p></div>
            <button className="secondary-button compact-button" type="button" onClick={() => setAuditPolicy(null)}>Close</button>
          </div>
          {!auditItems.length ? <p>No changes are recorded yet.</p> : <div className="policy-audit-list">
            {auditItems.map((item) => <article key={item.id}><strong>{item.action}</strong><small>{new Date(item.created_at).toLocaleString()} · {item.changed_fields.join(", ") || "No field details"}</small></article>)}
          </div>}
        </section>}
      </>}
  </>;
}
