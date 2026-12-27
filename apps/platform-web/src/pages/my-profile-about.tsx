import { useEffect, useState, type ReactNode } from "react";
import { Armchair, Clock3, Edit3, Globe2, Mail, MapPin, Network, Phone, Plus, UserRound } from "lucide-react";
import { api } from "../lib/api";
import { LoadingState } from "../components/ui";
import { EmployeeFields } from "../modules/core/pages/employee-profile-tab-content";
import { dayLabel, messageOf, words } from "../modules/core/pages/employee-wall-parts";
import { scheduleHours } from "./my-activity";
import { InlineForm } from "./my-inline-form";
import { useLoaded, type MyProfileData } from "./my-profile-data";
import { MyProfileChanges } from "./my-profile-changes";
import { Table } from "./my-profile-ui";

type Extras = { about_me: string | null; tags: string[]; seating_location: string | null; phone_extension: string | null };
const orMissing = (value?: string | null) => value?.trim() || "Not recorded";
const dateOr = (value?: string | null) => value ? dayLabel(value) : "Not recorded";
const wordsOr = (value?: string | null) => value ? words(value) : "Not recorded";
const joined = (...parts: Array<string | null | undefined>) => parts.filter((part) => part?.trim()).join(", ") || "Not recorded";
const zoneLabel = (timeZone: string) => {
  const part = (timeZoneName: "long" | "longOffset") => new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName }).formatToParts(new Date()).find((item) => item.type === "timeZoneName")?.value ?? "";
  return { name: part("long"), offset: part("longOffset") };
};

function ProfileCard({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section className="employee-wall-card my-card my-section" aria-label={title}><div className="my-section-title"><h2>{title}</h2>{action}</div>{children}</section>;
}

type History = { kind: "previous_details" | "qualification_details" | "family_details"; title: string; empty: string; list: string; head: string[]; row: (item: Record<string, string | number | null | undefined>) => ReactNode[] };
const histories: History[] = [
  { kind: "previous_details", title: "Work experience", empty: "No previous employment recorded.", list: "employments", head: ["Company", "Job title", "From", "To"],
    row: (item) => [<strong>{item.employer_name}</strong>, item.job_title || "—", item.start_date ? dayLabel(String(item.start_date)) : "—", item.end_date ? dayLabel(String(item.end_date)) : "—"] },
  { kind: "qualification_details", title: "Education", empty: "No qualifications recorded.", list: "qualifications", head: ["Qualification", "Institution", "Specialization", "Year"],
    row: (item) => [<strong>{item.qualification}</strong>, item.institution || "—", item.specialization || "—", item.year_of_passing || "—"] },
  { kind: "family_details", title: "Family details", empty: "No family members recorded.", list: "members", head: ["Name", "Relationship"],
    row: (item) => [<strong>{item.name}</strong>, item.relationship ? words(String(item.relationship)) : "—"] },
];

function HistoryCard({ item, employeeId, off }: { item: History; employeeId: string | undefined; off: string }) {
  const [rows, setRows] = useState<Array<Record<string, string | number | null>> | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (off || !employeeId) return;
    let active = true;
    void api<{ data: Record<string, unknown> }>(`/hrms/core/employees/${encodeURIComponent(employeeId)}/details/${item.kind}`)
      .then(({ data }) => { if (active) setRows(Array.isArray(data?.[item.list]) ? data[item.list] as Array<Record<string, string | number | null>> : []); })
      .catch((problem) => { if (active) setError(messageOf(problem, "Could not load this section.")); });
    return () => { active = false; };
  }, [employeeId, item, off]);
  return <ProfileCard title={item.title}>{off ? <p className="my-blank">{off}</p> : error ? <p className="employee-wall-error" role="alert">{error}</p>
    : !rows ? <p className="my-blank">{employeeId ? "Loading…" : "No employee record is available."}</p>
      : <Table head={item.head} rows={rows.map((row, index) => ({ key: String(index), cells: item.row(row) }))} empty={<p className="my-blank">{item.empty}</p>} />}</ProfileCard>;
}

export function MyProfileAbout({ email, phone, workspace, role, data, editor, onEdit }: {
  email: string; phone: string | null; workspace: string | null; role: string; data: MyProfileData;
  /** The open edit form, if any. */
  editor: ReactNode; onEdit: () => void;
}) {
  const { me, schedule } = data;
  const extras = useLoaded<Extras>("/hrms/workspace/my/profile", data.workspaceOff);
  const [editing, setEditing] = useState<"" | "about" | "tags" | "place">("");
  const mine = extras.value;
  const save = async (values: Partial<Extras>) => { await api("/hrms/workspace/my/profile", { method: "PATCH", body: JSON.stringify(values) }); await extras.reload(); };
  const edit = (part: typeof editing, label: string) => mine && editing !== part && <button type="button" className="my-button" aria-label={label} onClick={() => setEditing(part)}>Edit</button>;
  const close = () => setEditing("");
  const nothing = (icon: ReactNode, title: string, hint: string) => <div className="my-prompt"><span aria-hidden="true">{icon}</span><p>{title}</p><small>{extras.off || extras.error || (extras.busy ? "Loading…" : hint)}</small></div>;
  const person = me.value?.employee;
  const today = schedule.value?.days.find((day) => day.date === schedule.value?.today);
  const zone = schedule.value ? zoneLabel(schedule.value.timezone) : null;
  const tiles: Array<{ icon: ReactNode; label: string; value: ReactNode }> = [
    { icon: <Network size={17} />, label: "Department", value: person?.department_name },
    { icon: <Clock3 size={17} />, label: "Shift", value: today?.starts_at && <>{today.shift_name ?? "Working hours"} <span>({scheduleHours(today)})</span></> },
    { icon: <Globe2 size={17} />, label: "Time zone", value: zone && <>{zone.name} <span>({zone.offset})</span></> },
    { icon: <Armchair size={17} />, label: "Seating location", value: mine?.seating_location },
    { icon: <Mail size={17} />, label: "Email address", value: email },
    { icon: <Phone size={17} />, label: "Work phone number", value: phone },
    { icon: <Phone size={17} />, label: "Extension", value: mine?.phone_extension },
    { icon: <MapPin size={17} />, label: "Work location", value: person?.location_name },
    { icon: <UserRound size={17} />, label: "Reporting manager", value: person?.manager_name },
  ];
  const personal = (fields: Array<{ label: string; value: ReactNode }>) => person ? <EmployeeFields fields={fields} />
    : <p className="my-blank">{me.off || (me.busy ? "Loading…" : "Could not be loaded.")}</p>;
  const sameAddress = person?.permanent_same_as_current;
  const current = joined(person?.current_address, person?.current_city, person?.current_state, person?.current_postal_code, person?.current_country_code);

  return <>
    {me.error && <p className="employee-wall-error" role="alert">{me.error} <button type="button" className="employee-wall-more-link" onClick={() => void me.reload()}>Retry</button></p>}
    {editor && <ProfileCard title="Edit profile">{editor}</ProfileCard>}
    <section className="employee-wall-card my-tiles" aria-label="Summary">{me.busy ? <LoadingState label="Loading your details…" /> : <dl>{tiles.map((tile) => <div key={tile.label}>
      <span aria-hidden="true">{tile.icon}</span><div><dt>{tile.label}</dt><dd>{tile.value || <span aria-label="Not recorded">—</span>}</dd></div></div>)}</dl>}
      {editing === "place" ? <InlineForm label="Seating and extension" submit="Save" onClose={close} fields={[
        { name: "seating_location", label: "Seating location", value: mine?.seating_location ?? "", maxLength: 120 }, { name: "phone_extension", label: "Extension", value: mine?.phone_extension ?? "", maxLength: 10, pattern: "[0-9]*", hint: "Digits only" }]}
        onSubmit={(values) => save(values)} /> : mine && <button type="button" className="my-button my-tiles-edit" onClick={() => setEditing("place")}>Edit seating and extension</button>}</section>
    <ProfileCard title="About me" action={edit("about", "Edit About me")}>{editing === "about" ? <InlineForm label="About me" submit="Save" onClose={close} fields={[{ name: "about_me", label: "Introduction", type: "textarea", value: mine?.about_me ?? "", maxLength: 2000 }]} onSubmit={(values) => save(values)} />
      : mine?.about_me ? <p className="my-about">{mine.about_me}</p> : nothing(<Edit3 size={16} />, "No introduction yet", "Select Edit to tell people about your work.")}</ProfileCard>
    <ProfileCard title="Tags" action={edit("tags", "Edit tags")}>{editing === "tags" ? <InlineForm label="Tags" submit="Save" onClose={close} fields={[{ name: "tags", label: "Tags", value: mine?.tags.join(", "), maxLength: 800, hint: "Separate tags with commas. Up to 20." }]}
      onSubmit={(values) => save({ tags: values.tags.split(",").map((tag) => tag.trim()).filter(Boolean) })} />
      : mine?.tags.length ? <ul className="my-tags">{mine.tags.map((tag) => <li key={tag}>{tag}</li>)}</ul> : nothing(<Plus size={16} />, "No tags yet", "Select Edit to add your skills and interests.")}</ProfileCard>
    <ProfileCard title="Work information">{personal([
      { label: "Employee code", value: orMissing(person?.employee_code) }, { label: "Job title", value: orMissing(person?.job_title) },
      { label: "Designation", value: orMissing(person?.designation_name) }, { label: "Employment type", value: wordsOr(person?.employment_type) },
      { label: "Employment status", value: wordsOr(person?.status) }, { label: "Joined", value: dateOr(person?.hire_date) },
      { label: "Confirmation date", value: dateOr(person?.confirmation_date) }, { label: "Company", value: orMissing(person?.company_name) },
    ])}</ProfileCard>
    <ProfileCard title="Personal details">{personal([
      { label: "Full name", value: orMissing(person?.full_name) }, { label: "Date of birth", value: dateOr(person?.date_of_birth) },
      { label: "Gender", value: wordsOr(person?.gender) }, { label: "Marital status", value: wordsOr(person?.marital_status) },
      { label: "Blood group", value: orMissing(person?.blood_group) }, { label: "Nationality", value: orMissing(person?.nationality) },
    ])}</ProfileCard>
    <ProfileCard title="Contact details" action={!editor && <button type="button" className="my-button" onClick={onEdit}>Edit name and phone</button>}>{personal([
      { label: "Personal email", value: orMissing(person?.personal_email) }, { label: "Phone on employee record", value: orMissing(person?.phone) },
      { label: "Current address", value: current }, { label: "Permanent address", value: sameAddress ? current
        : joined(person?.permanent_address, person?.permanent_city, person?.permanent_state, person?.permanent_postal_code, person?.permanent_country_code) },
    ])}</ProfileCard>
    <MyProfileChanges person={person} off={data.workspaceOff} />
    <ProfileCard title="Emergency contact">{personal([
      { label: "Name", value: orMissing(person?.emergency_contact_name) }, { label: "Relationship", value: wordsOr(person?.emergency_contact_relationship) },
      { label: "Phone", value: orMissing(person?.emergency_contact_phone) },
    ])}</ProfileCard>
    {histories.map((item) => <HistoryCard key={item.kind} item={item} employeeId={person?.id} off={data.team.linked ? me.off : "HR keeps this information. Contact HR to view or change it."} />)}
    <ProfileCard title="Account"><EmployeeFields fields={[{ label: "Workspace", value: orMissing(workspace) }, { label: "Active role", value: role }]} /></ProfileCard>
  </>;
}
