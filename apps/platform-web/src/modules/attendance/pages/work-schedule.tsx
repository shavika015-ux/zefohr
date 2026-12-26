import { useEffect, useState, type FormEvent } from "react";
import { Archive, CalendarClock, CirclePlus, Clock3, Copy, Edit3, RotateCcw } from "lucide-react";
import { ApiError, api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";

type WorkSettings = {
  timezone: string;
  working_days: boolean[];
  starts_at: string;
  ends_at: string;
  break_minutes: number;
  grace_minutes: number;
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
  overtime_eligible_employee_types:string[];
  comp_off_enabled: boolean;
  comp_off_minimum_hours: number | string | null;
  comp_off_expiry_days: number | null;
  comp_off_approval_required: boolean;
};
type Holiday = {
  id: string;
  holiday_date: string;
  name: string;
  kind: "public" | "company" | "optional";
  location_id: string | null;
  location_name: string | null;
  calendar_id:string|null;
  calendar_name?:string|null;
  calendar_year?:number|null;
  archived_at: string | null;
};
type Location = { id: string; name: string; city: string | null; state: string | null };
type HolidayCalendar={id:string;code:string;name:string;calendar_year:number;optional_holiday_limit:number;status:"active"|"inactive";locations:Location[];source_template_name?:string|null;source_template_version?:number|null};
type PublishedHolidayTemplate={id:string;state_id:string|null;state_name:string|null;state_code:string|null;calendar_year:number;version:number;name:string;optional_holiday_limit:number;holidays:Array<{holiday_date:string;name:string;kind:"public"|"optional";source_reference:string|null}>};
type Shift = {
  id: string;
  name: string;
  starts_at: string;
  ends_at: string;
  shift_type: "general" | "night" | "rotational";
  rotation_cycle_weeks: number | null;
  working_days: boolean[];
  break_minutes: number;
  grace_minutes: number;
  half_day_hours:number|string;
  is_default: boolean;
  archived_at: string | null;
};
type WorkSchedule = {
  settings: WorkSettings;
  settings_configured: boolean;
  holidays: Holiday[];
  calendars:HolidayCalendar[];
  calendar_schema_ready:boolean;
  shifts: Shift[];
  locations: Location[];
  attendance_setup_ready:boolean;
  weekly_off_policies:WeeklyOffPolicy[];
  shift_rosters:ShiftRoster[];
  employees:Employee[];
};
type ScheduleTab = "calendar" | "rules" | "calendars" | "holidays" | "shifts" | "weekly-offs" | "rosters";
type ShiftForm = Omit<Shift, "id" | "archived_at">;
type CalendarForm={code:string;name:string;calendar_year:number;optional_holiday_limit:number;location_ids:string[];status:"active"|"inactive"};
type Employee={id:string;employee_code:string;full_name:string;employment_type:string;location_id:string|null};
type WeeklyOffPolicy={id:string;code:string;name:string;working_days:boolean[];archived_at:string|null;locations:Array<{id:string;name:string}>};
type ShiftRoster={id:string;employee_id:string;employee_code:string;full_name:string;shift_ids:string[];starts_on:string;ends_on:string|null;archived_at:string|null};
type WeeklyOffForm={code:string;name:string;working_days:boolean[];location_ids:string[]};
type RosterForm={employee_id:string;shift_ids:string[];starts_on:string;ends_on:string};
const newWeeklyOffForm=():WeeklyOffForm=>({code:"",name:"",working_days:[true,true,true,true,true,false,false],location_ids:[]});
const newRosterForm=():RosterForm=>({employee_id:"",shift_ids:[],starts_on:new Date().toISOString().slice(0,10),ends_on:""});
const newCalendarForm=():CalendarForm=>({code:"",name:"",calendar_year:new Date().getFullYear(),optional_holiday_limit:0,location_ids:[],status:"active"});

const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const defaultSettings: WorkSettings = {
  timezone: "Asia/Kolkata",
  working_days: [true, true, true, true, true, false, false],
  starts_at: "09:00",
  ends_at: "18:00",
  break_minutes: 60,
  grace_minutes: 10,
  half_day_hours: 4,
  full_day_hours: 8,
  late_marks_to_half_day: 0,
  late_mark_period_days: 30,
  early_exit_grace_minutes: 0,
  early_exit_marks_to_half_day: 0,
  absent_below_hours: null,
  missed_punch_action: "review",
  overtime_enabled: false,
  overtime_weekday_multiplier: null,
  overtime_weekend_multiplier: null,
  overtime_holiday_multiplier: null,
  overtime_max_hours_month: null,
  overtime_approval_required: true,
  overtime_eligible_employee_types:[],
  comp_off_enabled: false,
  comp_off_minimum_hours: null,
  comp_off_expiry_days: null,
  comp_off_approval_required: true,
};
const blankShift: ShiftForm = {
  name: "",
  starts_at: "09:00",
  ends_at: "18:00",
  shift_type: "general",
  rotation_cycle_weeks: null,
  working_days: [true, true, true, true, true, false, false],
  break_minutes: 60,
  grace_minutes: 10,
  half_day_hours:4,
  is_default: false,
};
const timeZones = [
  "Asia/Kolkata", "UTC", "Asia/Dubai", "Asia/Singapore",
  "Europe/London", "Europe/Paris", "America/New_York", "America/Los_Angeles",
  "Australia/Sydney",
];
const dateText = (value: string) => new Intl.DateTimeFormat("en-IN", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
}).format(new Date(`${value.slice(0, 10)}T00:00:00Z`));
const shortTime = (value: string) => value.slice(0, 5);
const normalizeSettings = (value: WorkSettings): WorkSettings => {
  const { updated_at: _updatedAt, ...editableSettings } =
    value as WorkSettings & { updated_at?: string };
  return {
    ...defaultSettings,
    ...editableSettings,
    starts_at: shortTime(value.starts_at),
    ends_at: shortTime(value.ends_at),
    half_day_hours: Number(value.half_day_hours),
    full_day_hours: Number(value.full_day_hours),
  };
};

export function WorkSchedulePage() {
  const [tab, setTab] = useState<ScheduleTab>("calendar");
  const [settings, setSettings] = useState<WorkSettings>(defaultSettings);
  const [settingsConfigured, setSettingsConfigured] = useState(false);
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [calendars,setCalendars]=useState<HolidayCalendar[]>([]);
  const [calendarSchemaReady,setCalendarSchemaReady]=useState(false);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [attendanceSetupReady,setAttendanceSetupReady]=useState(false);
  const [weeklyOffPolicies,setWeeklyOffPolicies]=useState<WeeklyOffPolicy[]>([]);
  const [shiftRosters,setShiftRosters]=useState<ShiftRoster[]>([]);
  const [employees,setEmployees]=useState<Employee[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [holidayName, setHolidayName] = useState("");
  const [holidayDate, setHolidayDate] = useState("");
  const [holidayKind, setHolidayKind] = useState<Holiday["kind"]>("company");
  const [holidayLocationId, setHolidayLocationId] = useState("");
  const [holidayCalendarId,setHolidayCalendarId]=useState("");
  const [editingHolidayId,setEditingHolidayId]=useState<string|null>(null);
  const [calendarForm,setCalendarForm]=useState<CalendarForm>(newCalendarForm);
  const [editingCalendarId,setEditingCalendarId]=useState<string|null>(null);
  const [templateCopyOpen,setTemplateCopyOpen]=useState(false);
  const [publishedTemplates,setPublishedTemplates]=useState<PublishedHolidayTemplate[]>([]);
  const [selectedTemplateId,setSelectedTemplateId]=useState("");
  const [templateCopyName,setTemplateCopyName]=useState("");
  const [templateCopyLocationIds,setTemplateCopyLocationIds]=useState<string[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [shiftForm, setShiftForm] = useState<ShiftForm>(blankShift);
  const [editingShift, setEditingShift] = useState<string | null>(null);
  const [weeklyOffForm,setWeeklyOffForm]=useState<WeeklyOffForm>(newWeeklyOffForm);
  const [editingWeeklyOff,setEditingWeeklyOff]=useState<string|null>(null);
  const [rosterForm,setRosterForm]=useState<RosterForm>(newRosterForm);
  const [editingRoster,setEditingRoster]=useState<string|null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [notEnabled, setNotEnabled] = useState(false);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api<WorkSchedule>("/hrms/work-schedule");
      setSettings(normalizeSettings(data.settings));
      setSettingsConfigured(data.settings_configured);
      setHolidays(data.holidays);
      setCalendars(data.calendars??[]);
      setCalendarSchemaReady(data.calendar_schema_ready===true);
      setShifts(data.shifts);
      setLocations(data.locations ?? []);
      setAttendanceSetupReady(data.attendance_setup_ready===true);
      setWeeklyOffPolicies(data.weekly_off_policies??[]);
      setShiftRosters(data.shift_rosters??[]);
      setEmployees(data.employees??[]);
    } catch (problem) {
      if (problem instanceof ApiError && problem.code === "MODULE_NOT_ENABLED") setNotEnabled(true);
      else setError(problem instanceof Error ? problem.message : "Could not load work schedule.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const toggleDay = (days: boolean[], index: number) =>
    days.map((active, dayIndex) => dayIndex === index ? !active : active);

  const saveSettings = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const saved = await api<WorkSettings>("/hrms/work-schedule/settings", {
        method: "PATCH",
        body: JSON.stringify({
          ...settings,
          break_minutes: Number(settings.break_minutes),
          grace_minutes: Number(settings.grace_minutes),
          half_day_hours: Number(settings.half_day_hours),
          full_day_hours: Number(settings.full_day_hours),
          late_marks_to_half_day: Number(settings.late_marks_to_half_day),
          late_mark_period_days: Number(settings.late_mark_period_days),
          early_exit_grace_minutes: Number(settings.early_exit_grace_minutes),
          early_exit_marks_to_half_day: Number(settings.early_exit_marks_to_half_day),
          absent_below_hours: settings.absent_below_hours === "" ? null : settings.absent_below_hours == null ? null : Number(settings.absent_below_hours),
          overtime_weekday_multiplier: settings.overtime_weekday_multiplier === "" || settings.overtime_weekday_multiplier == null ? null : Number(settings.overtime_weekday_multiplier),
          overtime_weekend_multiplier: settings.overtime_weekend_multiplier === "" || settings.overtime_weekend_multiplier == null ? null : Number(settings.overtime_weekend_multiplier),
          overtime_holiday_multiplier: settings.overtime_holiday_multiplier === "" || settings.overtime_holiday_multiplier == null ? null : Number(settings.overtime_holiday_multiplier),
          overtime_max_hours_month: settings.overtime_max_hours_month === "" ? null : settings.overtime_max_hours_month == null ? null : Number(settings.overtime_max_hours_month),
          comp_off_minimum_hours: settings.comp_off_minimum_hours === "" || settings.comp_off_minimum_hours == null ? null : Number(settings.comp_off_minimum_hours),
          comp_off_expiry_days: settings.comp_off_expiry_days == null ? null : Number(settings.comp_off_expiry_days),
        }),
      });
      setSettings(normalizeSettings(saved));
      setSettingsConfigured(true);
      setNotice("Attendance and schedule settings saved.");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save work calendar settings.");
    } finally { setBusy(false); }
  };

  const addHoliday = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      await api(editingHolidayId?`/hrms/work-schedule/holidays/${editingHolidayId}`:"/hrms/work-schedule/holidays", {
        method: editingHolidayId?"PATCH":"POST",
        body: JSON.stringify({ holiday_date: holidayDate, name: holidayName.trim(), kind: holidayKind, location_id: holidayLocationId || null,calendar_id:holidayCalendarId||null }),
      });
      setHolidayName(""); setHolidayDate(""); setHolidayKind("company"); setHolidayLocationId("");setHolidayCalendarId("");setEditingHolidayId(null);
      setNotice(editingHolidayId?"Holiday updated in the work calendar.":"Holiday added to the work calendar.");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not add holiday.");
    } finally { setBusy(false); }
  };

  const saveCalendar=async(event:FormEvent)=>{
    event.preventDefault();setBusy(true);setError("");setNotice("");
    try{
      const body=JSON.stringify({...calendarForm,code:calendarForm.code.trim().toUpperCase(),name:calendarForm.name.trim(),
        calendar_year:Number(calendarForm.calendar_year),optional_holiday_limit:Number(calendarForm.optional_holiday_limit)});
      await api(editingCalendarId?`/hrms/work-schedule/calendars/${editingCalendarId}`:"/hrms/work-schedule/calendars",
        {method:editingCalendarId?"PATCH":"POST",body});
      setCalendarForm(newCalendarForm());setEditingCalendarId(null);
      setNotice(editingCalendarId?"Holiday calendar updated.":"Holiday calendar created.");
      await load();
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not save the holiday calendar.");}
    finally{setBusy(false);}
  };
  const editCalendar=(calendar:HolidayCalendar)=>{
    setEditingCalendarId(calendar.id);
    setCalendarForm({code:calendar.code,name:calendar.name,calendar_year:calendar.calendar_year,
      optional_holiday_limit:calendar.optional_holiday_limit,status:calendar.status,
      location_ids:calendar.locations.map(location=>location.id)});
    setError("");setNotice("");
  };
  const selectedTemplate=publishedTemplates.find(template=>template.id===selectedTemplateId)??null;
  const templateEligibleLocations=selectedTemplate?.state_id
    ?locations.filter(location=>{
      const locationState=location.state?.trim().toLocaleLowerCase();
      return Boolean(locationState&&[selectedTemplate.state_name,selectedTemplate.state_code]
        .some(value=>value?.trim().toLocaleLowerCase()===locationState));
    })
    :locations;
  const openTemplateCopy=async()=>{
    setBusy(true);setError("");setNotice("");
    try{
      const result=await api<{items:PublishedHolidayTemplate[]}>("/hrms/work-schedule/calendars/templates");
      setPublishedTemplates(result.items);
      setSelectedTemplateId(result.items[0]?.id??"");
      setTemplateCopyName(result.items[0]?`${result.items[0].name} · ${result.items[0].calendar_year}`:"");
      const first=result.items[0];
      setTemplateCopyLocationIds(first?.state_id?locations.filter(location=>{
        const locationState=location.state?.trim().toLocaleLowerCase();
        return Boolean(locationState&&[first.state_name,first.state_code].some(value=>value?.trim().toLocaleLowerCase()===locationState));
      }).map(location=>location.id):[]);
      setTemplateCopyOpen(true);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not load published calendar templates.");}
    finally{setBusy(false);}
  };
  const chooseTemplate=(id:string)=>{
    const chosen=publishedTemplates.find(template=>template.id===id);
    setSelectedTemplateId(id);
    setTemplateCopyName(chosen?`${chosen.name} · ${chosen.calendar_year}`:"");
    setTemplateCopyLocationIds(chosen?.state_id?locations.filter(location=>{
      const locationState=location.state?.trim().toLocaleLowerCase();
      return Boolean(locationState&&[chosen.state_name,chosen.state_code].some(value=>value?.trim().toLocaleLowerCase()===locationState));
    }).map(location=>location.id):[]);
  };
  const copyPublishedTemplate=async()=>{
    if(!selectedTemplateId||!templateCopyLocationIds.length)return;
    setBusy(true);setError("");setNotice("");
    try{
      const copied=await api<HolidayCalendar&{copied_holidays:number}>(
        `/hrms/work-schedule/calendars/templates/${selectedTemplateId}/copy`,
        {method:"POST",body:JSON.stringify({name:templateCopyName.trim(),location_ids:templateCopyLocationIds})},
      );
      setTemplateCopyOpen(false);
      setNotice(`Copied ${copied.copied_holidays} holidays into ${copied.name}. The platform template remains unchanged.`);
      await load();
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not copy this calendar template.");}
    finally{setBusy(false);}
  };
  const editHoliday=(holiday:Holiday)=>{
    setEditingHolidayId(holiday.id);
    setHolidayName(holiday.name);
    setHolidayDate(holiday.holiday_date.slice(0,10));
    setHolidayKind(holiday.kind);
    setHolidayLocationId(holiday.location_id??"");
    setHolidayCalendarId(holiday.calendar_id??"");
    setError("");setNotice("");
  };
  const cancelHolidayEdit=()=>{
    setEditingHolidayId(null);setHolidayName("");setHolidayDate("");setHolidayKind("company");
    setHolidayLocationId("");setHolidayCalendarId("");
  };

  const updateHolidayStatus = async (holiday: Holiday) => {
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/hrms/work-schedule/holidays/${holiday.id}/${holiday.archived_at ? "restore" : "archive"}`, { method: "POST" });
      setNotice(holiday.archived_at ? "Holiday restored." : "Holiday archived.");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not update holiday.");
    } finally { setBusy(false); }
  };

  const saveShift = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const body = JSON.stringify({
        ...shiftForm,
        name: shiftForm.name.trim(),
        rotation_cycle_weeks: shiftForm.shift_type === "rotational" ? Number(shiftForm.rotation_cycle_weeks) : null,
        break_minutes: Number(shiftForm.break_minutes),
        grace_minutes: Number(shiftForm.grace_minutes),
        half_day_hours:Number(shiftForm.half_day_hours),
      });
      await api(editingShift
        ? `/hrms/work-schedule/shifts/${editingShift}`
        : "/hrms/work-schedule/shifts", {
        method: editingShift ? "PATCH" : "POST",
        body,
      });
      setShiftForm(blankShift); setEditingShift(null);
      setNotice(editingShift ? "Shift updated." : "Shift added.");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save shift.");
    } finally { setBusy(false); }
  };

  const editShift = (shift: Shift) => {
    setEditingShift(shift.id);
    setShiftForm({
      name: shift.name, starts_at: shortTime(shift.starts_at), ends_at: shortTime(shift.ends_at),
      shift_type: shift.shift_type, rotation_cycle_weeks: shift.rotation_cycle_weeks,
      working_days: shift.working_days, break_minutes: shift.break_minutes,
      grace_minutes: shift.grace_minutes,half_day_hours:Number(shift.half_day_hours), is_default: shift.is_default,
    });
    setError(""); setNotice("");
  };

  const updateShiftStatus = async (shift: Shift) => {
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/hrms/work-schedule/shifts/${shift.id}/${shift.archived_at ? "restore" : "archive"}`, { method: "POST" });
      setNotice(shift.archived_at ? "Shift restored." : "Shift archived.");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not update shift.");
    } finally { setBusy(false); }
  };

  const saveWeeklyOff=async(event:FormEvent)=>{
    event.preventDefault();setBusy(true);setError("");setNotice("");
    try{
      await api(editingWeeklyOff?`/hrms/work-schedule/weekly-off-policies/${editingWeeklyOff}`:"/hrms/work-schedule/weekly-off-policies",
        {method:editingWeeklyOff?"PATCH":"POST",body:JSON.stringify(weeklyOffForm)});
      setWeeklyOffForm(newWeeklyOffForm());setEditingWeeklyOff(null);
      setNotice(editingWeeklyOff?"Weekly-off policy updated.":"Weekly-off policy created.");
      await load();
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not save weekly-off policy.");}
    finally{setBusy(false);}
  };

  const archiveWeeklyOff=async(policy:WeeklyOffPolicy)=>{
    if(!window.confirm(`Archive weekly-off policy ${policy.name}?`))return;
    setBusy(true);setError("");setNotice("");
    try{await api(`/hrms/work-schedule/weekly-off-policies/${policy.id}/archive`,{method:"POST"});setNotice("Weekly-off policy archived.");await load();}
    catch(problem){setError(problem instanceof Error?problem.message:"Could not archive this policy.");}
    finally{setBusy(false);}
  };

  const restoreWeeklyOff=async(policy:WeeklyOffPolicy)=>{
    setBusy(true);setError("");setNotice("");
    try{await api(`/hrms/work-schedule/weekly-off-policies/${policy.id}/restore`,{method:"POST"});setNotice("Weekly-off policy restored.");await load();}
    catch(problem){setError(problem instanceof Error?problem.message:"Could not restore this policy. Check whether another active policy uses the same locations.");}
    finally{setBusy(false);}
  };

  const saveRoster=async(event:FormEvent)=>{
    event.preventDefault();setBusy(true);setError("");setNotice("");
    try{
      await api(editingRoster?`/hrms/work-schedule/shift-rosters/${editingRoster}`:"/hrms/work-schedule/shift-rosters",
        {method:editingRoster?"PATCH":"POST",body:JSON.stringify({...rosterForm,ends_on:rosterForm.ends_on||null})});
      setRosterForm(newRosterForm());setEditingRoster(null);
      setNotice(editingRoster?"Shift roster updated.":"Shift roster created.");
      await load();
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not save shift roster.");}
    finally{setBusy(false);}
  };

  const archiveRoster=async(roster:ShiftRoster)=>{
    if(!window.confirm(`Archive the shift roster for ${roster.full_name}?`))return;
    setBusy(true);setError("");setNotice("");
    try{await api(`/hrms/work-schedule/shift-rosters/${roster.id}/archive`,{method:"POST"});setNotice("Shift roster archived.");await load();}
    catch(problem){setError(problem instanceof Error?problem.message:"Could not archive this roster.");}
    finally{setBusy(false);}
  };

  const restoreRoster=async(roster:ShiftRoster)=>{
    setBusy(true);setError("");setNotice("");
    try{await api(`/hrms/work-schedule/shift-rosters/${roster.id}/restore`,{method:"POST"});setNotice("Shift roster restored.");await load();}
    catch(problem){setError(problem instanceof Error?problem.message:"Could not restore this roster. Check whether the employee already has an overlapping roster.");}
    finally{setBusy(false);}
  };

  if (notEnabled) return <>
    <PageHeading title="Work schedule" description="Set the working week, holidays, and shift patterns for your workspace." />
    <section className="state-panel"><span className="state-icon"><CalendarClock size={25} /></span><h2>Attendance isn’t enabled</h2><p>Work schedule settings are part of the Attendance module. Ask the account owner to review the available plans.</p></section>
  </>;

  return <>
    <PageHeading title="Work schedule" description="Configure workdays, holidays, and shift times for this workspace." />
    {notice && <p className="success-banner" role="status">{notice}</p>}
    {error && <p className="error-banner" role="alert">{error}</p>}
    <nav className="schedule-tabs" aria-label="Work schedule settings">
      {([
        ["calendar", "Calendar rules"],
        ["rules", "Attendance rules"],
        ["calendars","Holiday calendars"],
        ["holidays", "Holidays"],
        ["shifts", "Shifts"],
        ["weekly-offs","Weekly off policies"],
        ["rosters","Employee rosters"],
      ] as const).map(([value, label]) => <button
        key={value} type="button" className={tab === value ? "selected" : ""}
        aria-current={tab === value ? "page" : undefined} onClick={() => setTab(value)}
      >{label}</button>)}
    </nav>

    {loading ? <LoadingState label="Loading work schedule…" /> : tab === "calendar" ? <>
      <section className="panel schedule-note">
        <div className="module-icon blue"><CalendarClock size={18} /></div>
        <div><strong>{settingsConfigured ? "Workspace calendar is configured" : "Using the built-in workweek defaults"}</strong>
          <p>New defaults are Monday–Friday, 9:00–18:00, Asia/Kolkata, with a 10-minute grace period. Attendance records remain manually reviewed by HR.</p>
        </div>
      </section>
      <form className="panel schedule-form" onSubmit={(event) => void saveSettings(event)}>
        <div className="section-heading"><div><h2>Work calendar rules</h2><p>These settings define the workspace’s standard working day.</p></div><Clock3 size={20} /></div>
        <div className="hr-form-grid">
          <label>Time zone<input list="work-timezones" required value={settings.timezone} onChange={(event) => setSettings({ ...settings, timezone: event.target.value })} />
            <datalist id="work-timezones">{timeZones.map((zone) => <option key={zone} value={zone} />)}</datalist>
          </label>
          <label>Standard start<input type="time" required value={shortTime(settings.starts_at)} onChange={(event) => setSettings({ ...settings, starts_at: event.target.value })} /></label>
          <label>Standard end<input type="time" required value={shortTime(settings.ends_at)} onChange={(event) => setSettings({ ...settings, ends_at: event.target.value })} /></label>
          <label>Break length (minutes)<input type="number" min={0} max={240} required value={settings.break_minutes} onChange={(event) => setSettings({ ...settings, break_minutes: Number(event.target.value) })} /></label>
          <label>Late grace (minutes)<input type="number" min={0} max={120} required value={settings.grace_minutes} onChange={(event) => setSettings({ ...settings, grace_minutes: Number(event.target.value) })} /></label>
          <label>Half-day minimum (hours)<input type="number" min={0.5} max={12} step={0.5} required value={settings.half_day_hours} onChange={(event) => setSettings({ ...settings, half_day_hours: Number(event.target.value) })} /></label>
          <label>Full-day minimum (hours)<input type="number" min={1} max={24} step={0.5} required value={settings.full_day_hours} onChange={(event) => setSettings({ ...settings, full_day_hours: Number(event.target.value) })} /></label>
          <fieldset className="schedule-days hr-full-field"><legend>Working days</legend><div className="schedule-day-options">
            {weekdays.map((day, index) => <label key={day}><input type="checkbox" checked={settings.working_days[index]} onChange={() => setSettings({ ...settings, working_days: toggleDay(settings.working_days, index) })} /><span>{day}</span></label>)}
          </div></fieldset>
          <div className="hr-form-actions"><button className="primary-button" disabled={busy}>Save calendar rules</button></div>
        </div>
      </form>
    </> : tab === "rules" ? <>
      <section className="panel schedule-note">
        <div className="module-icon blue"><Clock3 size={18} /></div>
        <div><strong>Rules are configurable and do not rewrite past records</strong>
          <p>Late and early-exit counts are separate and use the same period. The mark that reaches its threshold makes that day a half-day and affects monthly payable/LOP totals. Payroll calculations remain separate; missing-punch handling applies during attendance processing.</p>
        </div>
      </section>
      <form className="panel schedule-form" onSubmit={(event) => void saveSettings(event)}>
        <div className="section-heading"><div><h2>Late, early-exit, and absence rules</h2><p>Set thresholds that fit your attendance policy.</p></div><Clock3 size={20} /></div>
        <div className="hr-form-grid">
          <label>Late marks for half-day (0 disables)<input type="number" min={0} max={31} value={settings.late_marks_to_half_day} onChange={(event) => setSettings({ ...settings, late_marks_to_half_day: Number(event.target.value) })} /></label>
          <label>Late-mark period (days)<input type="number" min={1} max={366} value={settings.late_mark_period_days} onChange={(event) => setSettings({ ...settings, late_mark_period_days: Number(event.target.value) })} /></label>
          <label>Early-exit grace (minutes)<input type="number" min={0} max={240} value={settings.early_exit_grace_minutes} onChange={(event) => setSettings({ ...settings, early_exit_grace_minutes: Number(event.target.value) })} /></label>
          <label>Early exits for half-day (0 disables)<input type="number" min={0} max={31} value={settings.early_exit_marks_to_half_day} onChange={(event) => setSettings({ ...settings, early_exit_marks_to_half_day: Number(event.target.value) })} /></label>
          <label>Absence threshold (hours, optional)<input type="number" min={0} max={24} step={0.5} value={settings.absent_below_hours ?? ""} onChange={(event) => setSettings({ ...settings, absent_below_hours: event.target.value === "" ? null : Number(event.target.value) })} placeholder="Not configured" /></label>
          <label>Missed-punch handling<select value={settings.missed_punch_action} onChange={(event) => setSettings({ ...settings, missed_punch_action: event.target.value as WorkSettings["missed_punch_action"] })}><option value="review">Send for HR review</option><option value="absent">Mark absent</option></select></label>
          <div className="hr-form-actions"><button className="primary-button" disabled={busy}>Save attendance rules</button></div>
        </div>
      </form>
      <form className="panel schedule-form" onSubmit={(event) => void saveSettings(event)}>
        <div className="section-heading"><div><h2>Overtime rules</h2><p>Configure weekday, weekend, and holiday multipliers and the monthly cap.</p></div><Clock3 size={20} /></div>
        <div className="hr-form-grid">
          <label className="policy-checkbox"><input type="checkbox" checked={settings.overtime_enabled} onChange={(event) => setSettings({ ...settings, overtime_enabled: event.target.checked })} />Enable overtime rules</label>
          <label>Weekday multiplier<input type="number" min={0.5} max={10} step={0.05} required={settings.overtime_enabled} disabled={!settings.overtime_enabled} value={settings.overtime_weekday_multiplier ?? ""} onChange={(event) => setSettings({ ...settings, overtime_weekday_multiplier: event.target.value === "" ? null : Number(event.target.value) })} /></label>
          <label>Weekend multiplier<input type="number" min={0.5} max={10} step={0.05} required={settings.overtime_enabled} disabled={!settings.overtime_enabled} value={settings.overtime_weekend_multiplier ?? ""} onChange={(event) => setSettings({ ...settings, overtime_weekend_multiplier: event.target.value === "" ? null : Number(event.target.value) })} /></label>
          <label>Holiday multiplier<input type="number" min={0.5} max={10} step={0.05} required={settings.overtime_enabled} disabled={!settings.overtime_enabled} value={settings.overtime_holiday_multiplier ?? ""} onChange={(event) => setSettings({ ...settings, overtime_holiday_multiplier: event.target.value === "" ? null : Number(event.target.value) })} /></label>
          <label>Maximum overtime hours per month<input type="number" min={0.5} max={744} step={0.5} disabled={!settings.overtime_enabled} value={settings.overtime_max_hours_month ?? ""} onChange={(event) => setSettings({ ...settings, overtime_max_hours_month: event.target.value === "" ? null : Number(event.target.value) })} placeholder="No cap configured" /></label>
          <label className="policy-checkbox"><input type="checkbox" disabled={!settings.overtime_enabled} checked={settings.overtime_approval_required} onChange={(event) => setSettings({ ...settings, overtime_approval_required: event.target.checked })} />Require approval</label>
          <fieldset className="schedule-days hr-full-field"><legend>Eligible employment types</legend><p>{attendanceSetupReady?"Leave all unchecked to allow overtime for every employment type.":"This eligibility filter becomes editable after migration 027."}</p><div className="schedule-day-options">
            {(["full_time","part_time","contractor","intern"] as const).map((type)=><label key={type}><input type="checkbox" disabled={!settings.overtime_enabled||!attendanceSetupReady} checked={settings.overtime_eligible_employee_types.includes(type)} onChange={event=>setSettings({...settings,overtime_eligible_employee_types:event.target.checked?[...settings.overtime_eligible_employee_types,type]:settings.overtime_eligible_employee_types.filter(value=>value!==type)})}/><span>{type.replace("_"," ")}</span></label>)}
          </div></fieldset>
          <div className="hr-form-actions"><button className="primary-button" disabled={busy}>Save overtime rules</button></div>
        </div>
      </form>
      <form className="panel schedule-form" onSubmit={(event) => void saveSettings(event)}>
        <div className="section-heading"><div><h2>Compensatory-off rules</h2><p>Define eligibility thresholds and expiry for work on weekly offs or holidays.</p></div><CalendarClock size={20} /></div>
        <div className="hr-form-grid">
          <label className="policy-checkbox"><input type="checkbox" checked={settings.comp_off_enabled} onChange={(event) => setSettings({ ...settings, comp_off_enabled: event.target.checked })} />Enable comp-off rules</label>
          <label>Minimum hours worked<input type="number" min={0.5} max={24} step={0.5} required={settings.comp_off_enabled} disabled={!settings.comp_off_enabled} value={settings.comp_off_minimum_hours ?? ""} onChange={(event) => setSettings({ ...settings, comp_off_minimum_hours: event.target.value === "" ? null : Number(event.target.value) })} /></label>
          <label>Comp-off expiry (days)<input type="number" min={1} max={730} required={settings.comp_off_enabled} disabled={!settings.comp_off_enabled} value={settings.comp_off_expiry_days ?? ""} onChange={(event) => setSettings({ ...settings, comp_off_expiry_days: event.target.value === "" ? null : Number(event.target.value) })} /></label>
          <label className="policy-checkbox"><input type="checkbox" disabled={!settings.comp_off_enabled} checked={settings.comp_off_approval_required} onChange={(event) => setSettings({ ...settings, comp_off_approval_required: event.target.checked })} />Require approval</label>
          <div className="hr-form-actions"><button className="primary-button" disabled={busy}>Save comp-off rules</button></div>
        </div>
      </form>
    </> : tab==="calendars"?<>
      {!calendarSchemaReady?<section className="panel schedule-note"><div className="module-icon blue"><CalendarClock size={18}/></div><div><strong>Holiday calendars are waiting for the approved database migration</strong><p>Existing holiday entries remain unchanged. Calendar setup becomes available after the schema is applied.</p></div></section>:<>
        <section className="panel schedule-form">
          <div className="section-heading"><div><h2>{editingCalendarId?"Edit holiday calendar":"Create holiday calendar"}</h2><p>Create an annual calendar and assign it to one or more active work locations.</p></div>
            <div className="template-copy-actions"><button type="button" className="secondary-button compact-button" disabled={busy} onClick={()=>void openTemplateCopy()}><Copy size={14}/>Copy published template</button><CalendarClock size={20}/></div></div>
          <form className="hr-form-grid" onSubmit={event=>void saveCalendar(event)}>
            <label>Calendar code<input required maxLength={40} value={calendarForm.code} onChange={event=>setCalendarForm({...calendarForm,code:event.target.value.toUpperCase()})} placeholder="e.g. DELHI-2026"/></label>
            <label>Calendar name<input required maxLength={160} value={calendarForm.name} onChange={event=>setCalendarForm({...calendarForm,name:event.target.value})} placeholder="e.g. Delhi 2026"/></label>
            <label>Year<input required type="number" min={2000} max={2200} value={calendarForm.calendar_year} onChange={event=>setCalendarForm({...calendarForm,calendar_year:Number(event.target.value)})}/></label>
            <label>Optional holidays allowed per employee<input required type="number" min={0} max={30} value={calendarForm.optional_holiday_limit} onChange={event=>setCalendarForm({...calendarForm,optional_holiday_limit:Number(event.target.value)})}/></label>
            <label>Status<select value={calendarForm.status} onChange={event=>setCalendarForm({...calendarForm,status:event.target.value as CalendarForm["status"]})}><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
            <fieldset className="schedule-days hr-full-field"><legend>Assigned locations</legend><p>Select every location covered by this calendar.</p><div className="schedule-day-options">
              {locations.map(location=><label key={location.id}><input type="checkbox" checked={calendarForm.location_ids.includes(location.id)} onChange={event=>setCalendarForm({...calendarForm,location_ids:event.target.checked?[...calendarForm.location_ids,location.id]:calendarForm.location_ids.filter(id=>id!==location.id)})}/><span>{location.name}{location.city?` · ${location.city}`:""}</span></label>)}
            </div>{!locations.length&&<span className="muted-copy">Create active work locations before setting up calendars.</span>}</fieldset>
            <div className="hr-form-actions"><button className="primary-button" disabled={busy||!locations.length}>{editingCalendarId?"Save calendar":"Create calendar"}</button>{editingCalendarId&&<button type="button" className="secondary-button" onClick={()=>{setCalendarForm(newCalendarForm());setEditingCalendarId(null);}}>Cancel edit</button>}</div>
          </form>
        </section>
        {templateCopyOpen&&<section className="panel schedule-form template-copy-panel" aria-label="Copy a published holiday calendar template">
          <div className="section-heading"><div><h2>Copy published template</h2><p>Copy dates into a new company-owned calendar. Changes here will not update the platform template.</p></div>
            <button type="button" className="secondary-button compact-button" onClick={()=>setTemplateCopyOpen(false)} disabled={busy}>Close</button></div>
          {!publishedTemplates.length?<div className="schedule-note"><CalendarClock size={16}/><p>No published templates are available. Ask the platform administrator to publish a verified state or All India template.</p></div>:<>
            <div className="hr-form-grid">
              <label>Published template<select value={selectedTemplateId} onChange={event=>chooseTemplate(event.target.value)}>
                {publishedTemplates.map(template=><option key={template.id} value={template.id}>
                  {template.name} · {template.calendar_year} · {template.state_name??"All India"} · v{template.version}
                </option>)}</select></label>
              <label>Company calendar name<input required maxLength={160} value={templateCopyName} onChange={event=>setTemplateCopyName(event.target.value)}/></label>
              {selectedTemplate&&<p className="template-copy-summary">{selectedTemplate.holidays.length} dated holidays · {selectedTemplate.optional_holiday_limit} optional holidays per employee · {selectedTemplate.state_name??"All India"}</p>}
              <fieldset className="schedule-days hr-full-field"><legend>Work locations</legend><p>Select the active work locations that should use this calendar.</p><div className="schedule-day-options">
                {templateEligibleLocations.map(location=><label key={location.id}><input type="checkbox" checked={templateCopyLocationIds.includes(location.id)}
                  onChange={event=>setTemplateCopyLocationIds(current=>event.target.checked?[...current,location.id]:current.filter(id=>id!==location.id))}/>
                  <span>{location.name}{location.city?` · ${location.city}`:""}{location.state?` · ${location.state}`:""}</span></label>)}
              </div>{selectedTemplate?.state_id&&!templateEligibleLocations.length&&<span className="muted-copy">No active work location matches the state on this template. Update the location’s saved state before copying it.</span>}
                {!locations.length&&<span className="muted-copy">Create active work locations before copying a calendar.</span>}</fieldset>
              <div className="hr-form-actions"><button type="button" className="primary-button" disabled={busy||!selectedTemplate||!templateCopyName.trim()||!templateCopyLocationIds.length} onClick={()=>void copyPublishedTemplate()}>
                {busy?"Copying…":"Copy into company calendar"}
              </button></div>
            </div>
          </>}
        </section>}
        <section className="panel schedule-list-panel">
          <div className="section-heading"><div><h2>Location calendars</h2><p>{calendars.length} calendars configured</p></div></div>
          {!calendars.length?<EmptyState title="No holiday calendars yet">Create one calendar for each year and location group you need.</EmptyState>:
            <div className="schedule-list">{calendars.map(calendar=><article className="schedule-item" key={calendar.id}>
              <div className="schedule-item-icon"><CalendarClock size={18}/></div>
               <div className="schedule-item-main"><strong>{calendar.name} · {calendar.calendar_year}</strong><small>{calendar.code} · {calendar.status} · {calendar.optional_holiday_limit} optional holidays per employee · {calendar.locations.map(location=>location.name).join(", ")}{calendar.source_template_name?` · copied from ${calendar.source_template_name} v${calendar.source_template_version}`:""}</small></div>
              <button type="button" className="secondary-button compact-button" disabled={busy} onClick={()=>editCalendar(calendar)}><Edit3 size={14}/>Edit</button>
            </article>)}</div>}
       </section>
      </>}
     </> : tab === "holidays" ? <>
       <section className="panel schedule-form">
         <div className="section-heading"><div><h2>{editingHolidayId?"Edit holiday":"Add a holiday"}</h2><p>Keep public, company, and optional holidays in one tenant calendar.</p></div><CirclePlus size={20} /></div>
        <form className="hr-form-grid" onSubmit={(event) => void addHoliday(event)}>
          <label>Holiday name<input required maxLength={160} value={holidayName} onChange={(event) => setHolidayName(event.target.value)} /></label>
          <label>Date<input required type="date" value={holidayDate} onChange={(event) => setHolidayDate(event.target.value)} /></label>
          <label>Holiday type<select value={holidayKind} onChange={(event) => setHolidayKind(event.target.value as Holiday["kind"])}><option value="company">Company</option><option value="public">Public</option><option value="optional">Optional</option></select></label>
           {calendarSchemaReady&&<label>Annual calendar<select value={holidayCalendarId} onChange={event=>{setHolidayCalendarId(event.target.value);setHolidayLocationId("");}}>
             <option value="">Existing unassigned holiday</option>
             {editingHolidayId&&holidayCalendarId&&!calendars.some(calendar=>calendar.id===holidayCalendarId)&&<option value={holidayCalendarId}>Current calendar</option>}
             {calendars.filter(calendar=>calendar.status==="active").map(calendar=><option key={calendar.id} value={calendar.id}>{calendar.name} · {calendar.calendar_year}</option>)}
           </select></label>}
           <label>Location<select value={holidayLocationId} onChange={(event) => setHolidayLocationId(event.target.value)}>
             <option value="">{holidayCalendarId?"All assigned locations":"All locations"}</option>
             {(holidayCalendarId?calendars.find(calendar=>calendar.id===holidayCalendarId)?.locations??[]:locations).map((location) => <option key={location.id} value={location.id}>{location.name}{location.city ? ` · ${location.city}` : ""}</option>)}
           </select></label>
           <div className="hr-form-actions"><button className="primary-button" disabled={busy}>{editingHolidayId?"Update holiday":"Add holiday"}</button>{editingHolidayId&&<button type="button" className="secondary-button" onClick={cancelHolidayEdit} disabled={busy}>Cancel edit</button>}</div>
        </form>
      </section>
      <section className="panel schedule-list-panel">
        <div className="section-heading"><div><h2>Holiday calendar</h2><p>{holidays.filter((holiday) => !holiday.archived_at).length} active holidays</p></div>
          <button className="secondary-button compact-button" type="button" onClick={() => setShowArchived(!showArchived)}>{showArchived ? "Hide archived" : "Show archived"}</button>
        </div>
        {holidays.filter((holiday) => showArchived || !holiday.archived_at).length === 0
          ? <EmptyState title={showArchived ? "No holidays yet" : "No active holidays"}>Add the dates your team observes.</EmptyState>
          : <div className="schedule-list">{holidays.filter((holiday) => showArchived || !holiday.archived_at).map((holiday) => <article className={`schedule-item ${holiday.archived_at ? "is-archived" : ""}`} key={holiday.id}>
            <div className="schedule-item-icon"><CalendarClock size={18} /></div><div className="schedule-item-main"><strong>{holiday.name}</strong><small>{dateText(holiday.holiday_date)} · {holiday.kind} · {holiday.location_name || "All locations"}{holiday.calendar_name?` · ${holiday.calendar_name}`:""} {holiday.archived_at ? "· Archived" : ""}</small></div>
             {!holiday.archived_at&&<button className="secondary-button compact-button" type="button" disabled={busy} onClick={()=>editHoliday(holiday)}><Edit3 size={14}/>Edit</button>}
             <button className="secondary-button compact-button" type="button" disabled={busy} onClick={() => void updateHolidayStatus(holiday)}>{holiday.archived_at ? <RotateCcw size={14} /> : <Archive size={14} />}{holiday.archived_at ? "Restore" : "Archive"}</button>
          </article>)}</div>}
      </section>
    </> : tab==="shifts" ? <>
      <section className="panel schedule-form">
        <div className="section-heading"><div><h2>{editingShift ? "Edit shift" : "Add a shift"}</h2><p>Configure general, overnight, or rotational shifts and their weekly offs.</p></div><Clock3 size={20} /></div>
        <form className="hr-form-grid" onSubmit={(event) => void saveShift(event)}>
          <label>Shift name<input required maxLength={100} value={shiftForm.name} onChange={(event) => setShiftForm({ ...shiftForm, name: event.target.value })} /></label>
          <label>Shift type<select value={shiftForm.shift_type} onChange={(event) => setShiftForm({ ...shiftForm, shift_type: event.target.value as ShiftForm["shift_type"], rotation_cycle_weeks: event.target.value === "rotational" ? 2 : null })}><option value="general">General</option><option value="night">Night / overnight</option><option value="rotational">Rotational</option></select></label>
          {shiftForm.shift_type === "rotational" && <label>Rotation cycle (weeks)<input required type="number" min={2} max={12} value={shiftForm.rotation_cycle_weeks ?? 2} onChange={(event) => setShiftForm({ ...shiftForm, rotation_cycle_weeks: Number(event.target.value) })} /></label>}
          <label>Start time<input required type="time" value={shortTime(shiftForm.starts_at)} onChange={(event) => setShiftForm({ ...shiftForm, starts_at: event.target.value })} /></label>
          <label>End time<input required type="time" value={shortTime(shiftForm.ends_at)} onChange={(event) => setShiftForm({ ...shiftForm, ends_at: event.target.value })} /></label>
          <p className="policy-note hr-full-field">If the end time is earlier than the start time, the shift ends the next day. Select weekly workdays below; unchecked days are weekly offs.</p>
          <label>Break length (minutes)<input required type="number" min={0} max={240} value={shiftForm.break_minutes} onChange={(event) => setShiftForm({ ...shiftForm, break_minutes: Number(event.target.value) })} /></label>
          <label>Late grace (minutes)<input required type="number" min={0} max={120} value={shiftForm.grace_minutes} onChange={(event) => setShiftForm({ ...shiftForm, grace_minutes: Number(event.target.value) })} /></label>
          <label>Half-day threshold (hours)<input required disabled={!attendanceSetupReady} type="number" min={0.5} max={12} step={0.5} value={shiftForm.half_day_hours} onChange={event=>setShiftForm({...shiftForm,half_day_hours:Number(event.target.value)})}/>{!attendanceSetupReady&&<small>Per-shift thresholds are available after migration 027; current shifts use 4 hours.</small>}</label>
          <fieldset className="schedule-days hr-full-field"><legend>Shift workdays</legend><div className="schedule-day-options">
            {weekdays.map((day, index) => <label key={day}><input type="checkbox" checked={shiftForm.working_days[index]} onChange={() => setShiftForm({ ...shiftForm, working_days: toggleDay(shiftForm.working_days, index) })} /><span>{day}</span></label>)}
          </div></fieldset>
          <label className="schedule-default"><input type="checkbox" checked={shiftForm.is_default} onChange={(event) => setShiftForm({ ...shiftForm, is_default: event.target.checked })} /><span>Make this the default shift</span></label>
          <div className="hr-form-actions"><button className="primary-button" disabled={busy}>{editingShift ? "Save shift" : "Add shift"}</button>{editingShift && <button className="secondary-button" type="button" onClick={() => { setShiftForm(blankShift); setEditingShift(null); }}>Cancel edit</button>}</div>
        </form>
      </section>
      <section className="panel schedule-list-panel">
        <div className="section-heading"><div><h2>Shift patterns</h2><p>{shifts.filter((shift) => !shift.archived_at).length} active shifts</p></div>
          <button className="secondary-button compact-button" type="button" onClick={() => setShowArchived(!showArchived)}>{showArchived ? "Hide archived" : "Show archived"}</button>
        </div>
        {shifts.filter((shift) => showArchived || !shift.archived_at).length === 0
          ? <EmptyState title={showArchived ? "No shifts yet" : "No active shifts"}>Add a shift pattern for your team.</EmptyState>
          : <div className="schedule-list">{shifts.filter((shift) => showArchived || !shift.archived_at).map((shift) => <article className={`schedule-item ${shift.archived_at ? "is-archived" : ""}`} key={shift.id}>
             <div className="schedule-item-icon"><Clock3 size={18} /></div><div className="schedule-item-main"><strong>{shift.name} {shift.is_default && <span className="schedule-default-badge">Default</span>}</strong><small>{shift.shift_type} · {shortTime(shift.starts_at)}–{shortTime(shift.ends_at)}{shift.ends_at < shift.starts_at ? " next day" : ""}{shift.shift_type === "rotational" ? ` · ${shift.rotation_cycle_weeks}-week cycle` : ""} · works {shift.working_days.map((active, index) => active ? weekdays[index].slice(0, 3) : null).filter(Boolean).join(", ") || "none"} · half-day at {shift.half_day_hours} hours · {shift.break_minutes} min break {shift.archived_at ? "· Archived" : ""}</small></div>
            {!shift.archived_at && <button className="secondary-button compact-button" type="button" disabled={busy} onClick={() => editShift(shift)}><Edit3 size={14} />Edit</button>}
            <button className="secondary-button compact-button" type="button" disabled={busy} onClick={() => void updateShiftStatus(shift)}>{shift.archived_at ? <RotateCcw size={14} /> : <Archive size={14} />}{shift.archived_at ? "Restore" : "Archive"}</button>
          </article>)}</div>}
       </section>
     </> : tab==="weekly-offs" ? <>
       {!attendanceSetupReady?<section className="panel schedule-note"><div className="module-icon blue"><CalendarClock size={18}/></div><div><strong>Weekly-off policies are waiting for migration 027</strong><p>Existing workday settings remain available. Apply the attendance setup migration to create reusable location-based weekly-off policies.</p></div></section>:<>
         <section className="panel schedule-form">
           <div className="section-heading"><div><h2>{editingWeeklyOff?"Edit weekly-off policy":"Create weekly-off policy"}</h2><p>Define the regular workweek for one or more locations.</p></div><CalendarClock size={20}/></div>
           <form className="hr-form-grid" onSubmit={event=>void saveWeeklyOff(event)}>
             <label>Policy code<input required maxLength={40} value={weeklyOffForm.code} onChange={event=>setWeeklyOffForm({...weeklyOffForm,code:event.target.value.toUpperCase()})} placeholder="e.g. INDIA-5DAY"/></label>
             <label>Policy name<input required maxLength={120} value={weeklyOffForm.name} onChange={event=>setWeeklyOffForm({...weeklyOffForm,name:event.target.value})} placeholder="e.g. Monday–Friday"/></label>
             <fieldset className="schedule-days hr-full-field"><legend>Working days</legend><div className="schedule-day-options">
               {weekdays.map((day,index)=><label key={day}><input type="checkbox" checked={weeklyOffForm.working_days[index]} onChange={()=>setWeeklyOffForm({...weeklyOffForm,working_days:toggleDay(weeklyOffForm.working_days,index)})}/><span>{day}</span></label>)}
             </div></fieldset>
             <fieldset className="schedule-days hr-full-field"><legend>Locations covered</legend><p>Choose at least one location.</p><div className="schedule-day-options">
               {locations.map(location=><label key={location.id}><input type="checkbox" checked={weeklyOffForm.location_ids.includes(location.id)} onChange={event=>setWeeklyOffForm({...weeklyOffForm,location_ids:event.target.checked?[...weeklyOffForm.location_ids,location.id]:weeklyOffForm.location_ids.filter(id=>id!==location.id)})}/><span>{location.name}{location.city?` · ${location.city}`:""}</span></label>)}
             </div>{!locations.length&&<span className="muted-copy">Create active work locations before setting up weekly-off policies.</span>}</fieldset>
             <div className="hr-form-actions"><button className="primary-button" disabled={busy||!locations.length||weeklyOffForm.location_ids.length===0}>{editingWeeklyOff?"Save policy":"Create policy"}</button>{editingWeeklyOff&&<button type="button" className="secondary-button" onClick={()=>{setWeeklyOffForm(newWeeklyOffForm());setEditingWeeklyOff(null);}}>Cancel edit</button>}</div>
           </form>
         </section>
         <section className="panel schedule-list-panel">
           <div className="section-heading"><div><h2>Weekly-off policies</h2><p>{weeklyOffPolicies.filter(policy=>!policy.archived_at).length} active policies</p></div><button className="secondary-button compact-button" type="button" onClick={()=>setShowArchived(!showArchived)}>{showArchived?"Hide archived":"Show archived"}</button></div>
           {!weeklyOffPolicies.filter(policy=>showArchived||!policy.archived_at).length?<EmptyState title="No weekly-off policies yet">Create a policy for each workweek and location group.</EmptyState>:
             <div className="schedule-list">{weeklyOffPolicies.filter(policy=>showArchived||!policy.archived_at).map(policy=><article className={`schedule-item ${policy.archived_at?"is-archived":""}`} key={policy.id}>
               <div className="schedule-item-icon"><CalendarClock size={18}/></div><div className="schedule-item-main"><strong>{policy.name}</strong><small>{policy.code} · works {policy.working_days.map((active,index)=>active?weekdays[index].slice(0,3):null).filter(Boolean).join(", ")} · {policy.locations.map(location=>location.name).join(", ")}{policy.archived_at?" · Archived":""}</small></div>
               {!policy.archived_at&&<button type="button" className="secondary-button compact-button" disabled={busy} onClick={()=>{setEditingWeeklyOff(policy.id);setWeeklyOffForm({code:policy.code,name:policy.name,working_days:policy.working_days,location_ids:policy.locations.map(location=>location.id)});setError("");setNotice("");}}><Edit3 size={14}/>Edit</button>}
               {!policy.archived_at&&<button type="button" className="secondary-button compact-button" disabled={busy} onClick={()=>void archiveWeeklyOff(policy)}><Archive size={14}/>Archive</button>}
               {policy.archived_at&&<button type="button" className="secondary-button compact-button" disabled={busy} onClick={()=>void restoreWeeklyOff(policy)}><RotateCcw size={14}/>Restore</button>}
             </article>)}</div>}
         </section>
       </>}
     </> : <>
       {!attendanceSetupReady?<section className="panel schedule-note"><div className="module-icon blue"><CalendarClock size={18}/></div><div><strong>Employee shift rosters are waiting for migration 027</strong><p>Manual and monthly spreadsheet attendance remain unchanged. Apply the attendance setup migration to assign existing shifts to employees by date range.</p></div></section>:<>
         <section className="panel schedule-form">
           <div className="section-heading"><div><h2>{editingRoster?"Edit employee shift roster":"Assign shifts to an employee"}</h2><p>Set one or more shifts in order for a date range. Rotational shifts follow the configured cycle.</p></div><CalendarClock size={20}/></div>
           <form className="hr-form-grid" onSubmit={event=>void saveRoster(event)}>
             <label>Employee<select required value={rosterForm.employee_id} onChange={event=>setRosterForm({...rosterForm,employee_id:event.target.value})}><option value="">Select employee</option>{employees.map(employee=><option key={employee.id} value={employee.id}>{employee.full_name} · {employee.employee_code}</option>)}</select></label>
             <label>Starts on<input required type="date" value={rosterForm.starts_on} onChange={event=>setRosterForm({...rosterForm,starts_on:event.target.value})}/></label>
             <label>Ends on (optional)<input type="date" min={rosterForm.starts_on} value={rosterForm.ends_on} onChange={event=>setRosterForm({...rosterForm,ends_on:event.target.value})}/></label>
             <fieldset className="schedule-days hr-full-field"><legend>Shift sequence</legend><p>For rotating rosters, choose shifts in the order they repeat; up to 12 shifts.</p><div className="schedule-day-options">
               {shifts.filter(shift=>!shift.archived_at).map(shift=><label key={shift.id}><input type="checkbox" disabled={!rosterForm.shift_ids.includes(shift.id)&&rosterForm.shift_ids.length>=12} checked={rosterForm.shift_ids.includes(shift.id)} onChange={event=>setRosterForm({...rosterForm,shift_ids:event.target.checked?[...rosterForm.shift_ids,shift.id]:rosterForm.shift_ids.filter(id=>id!==shift.id)})}/><span>{shift.name} · {shift.shift_type}</span></label>)}
             </div>{!shifts.some(shift=>!shift.archived_at)&&<span className="muted-copy">Create an active shift before assigning rosters.</span>}</fieldset>
             <div className="hr-form-actions"><button className="primary-button" disabled={busy||!employees.length||!shifts.some(shift=>!shift.archived_at)||!rosterForm.shift_ids.length}>{editingRoster?"Save roster":"Assign roster"}</button>{editingRoster&&<button type="button" className="secondary-button" onClick={()=>{setRosterForm(newRosterForm());setEditingRoster(null);}}>Cancel edit</button>}</div>
           </form>
         </section>
         <section className="panel schedule-list-panel">
           <div className="section-heading"><div><h2>Employee shift rosters</h2><p>{shiftRosters.filter(roster=>!roster.archived_at).length} active assignments</p></div><button className="secondary-button compact-button" type="button" onClick={()=>setShowArchived(!showArchived)}>{showArchived?"Hide archived":"Show archived"}</button></div>
           {!shiftRosters.filter(roster=>showArchived||!roster.archived_at).length?<EmptyState title="No shift rosters yet">Assign shift patterns to employees for a date range.</EmptyState>:
             <div className="schedule-list">{shiftRosters.filter(roster=>showArchived||!roster.archived_at).map(roster=><article className={`schedule-item ${roster.archived_at?"is-archived":""}`} key={roster.id}>
               <div className="schedule-item-icon"><Clock3 size={18}/></div><div className="schedule-item-main"><strong>{roster.full_name} · {roster.employee_code}</strong><small>{roster.shift_ids.map(id=>shifts.find(shift=>shift.id===id)?.name??"Archived shift").join(" → ")} · {dateText(roster.starts_on)} to {roster.ends_on?dateText(roster.ends_on):"No end date"}{roster.archived_at?" · Archived":""}</small></div>
               {!roster.archived_at&&<button type="button" className="secondary-button compact-button" disabled={busy} onClick={()=>{setEditingRoster(roster.id);setRosterForm({employee_id:roster.employee_id,shift_ids:roster.shift_ids,starts_on:roster.starts_on.slice(0,10),ends_on:roster.ends_on?.slice(0,10)??""});setError("");setNotice("");}}><Edit3 size={14}/>Edit</button>}
               {!roster.archived_at&&<button type="button" className="secondary-button compact-button" disabled={busy} onClick={()=>void archiveRoster(roster)}><Archive size={14}/>Archive</button>}
               {roster.archived_at&&<button type="button" className="secondary-button compact-button" disabled={busy} onClick={()=>void restoreRoster(roster)}><RotateCcw size={14}/>Restore</button>}
             </article>)}</div>}
         </section>
       </>}
     </>}
  </>;
}
