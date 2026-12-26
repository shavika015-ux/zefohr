import { useEffect, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { ArrowRight, Pencil } from "lucide-react";
import { api } from "../../lib/api";
import {
  Checks, Chips, ChoiceCards, ReadOnly, Section, Select, StepShell, Text,
  errorText, listLocations, useAction, useForm, type Location, type Row, type StepContext,
} from "./ui";

export function financialYear(date = new Date()) {
  const start = date.getMonth() >= 3 ? date.getFullYear() : date.getFullYear() - 1;
  return `${start}-${String(start + 1).slice(2)}`;
}

/** Month labels around today, such as "November 2026". */
export function monthOptions(from = -9, to = 6) {
  const now = new Date();
  return Array.from({ length: to - from + 1 }, (_, index) =>
    new Date(now.getFullYear(), now.getMonth() + from + index, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" }));
}

export type GeographyOption = { id: string; code: string; name: string };
type GeographyKind = "countries" | "states" | "cities";

export async function loadGeography(kind: GeographyKind, parentId?: string) {
  const options: GeographyOption[] = [];
  for (let page = 1; page <= 100; page++) {
    const query = new URLSearchParams({ page: String(page), page_size: "100", status: "active" });
    if (parentId) query.set("parent_id", parentId);
    const result = await api<{ items: GeographyOption[]; total: number }>(`/hrms/reference-masters/${kind}?${query}`);
    options.push(...result.items);
    if (options.length >= result.total) return options.sort((a, b) => a.name.localeCompare(b.name));
    if (!result.items.length) throw new Error(`The complete ${kind} list could not be loaded.`);
  }
  throw new Error(`The ${kind} list is too large to load.`);
}

export function DetailsStep({ ctx }: { ctx: StepContext }) {
  const { company } = ctx;
  const months = monthOptions();
  const form = useForm(ctx, "details", {
    legal_name: company?.legal_name ?? "", trade_name: company?.trade_name ?? "",
    industry: company?.organization_type ?? "", address: company?.address_line1 ?? company?.registered_address ?? "",
    postal_code: company?.postal_code ?? "", city: company?.city ?? "", state: company?.state ?? "",
    entity_type: "Private Limited", contract_workers: "None", establishment_type: "Office / shop",
    payroll_history: "Already paid salaries this year", last_month_paid: months[8]!, first_pay_run: months[9]!,
  });
  const { busy, error, run } = useAction();
  const selectedPayPractices = (form.data.pay_practices as string[] | undefined) ?? [];
  const setupAdditions = selectedPayPractices.map((id) => {
    const option = form.optionList("pay_practices").find((item) => item.id === id);
    return option?.description || option?.name;
  }).filter(Boolean);
  const [states, setStates] = useState<GeographyOption[]>([]);
  const [cities, setCities] = useState<GeographyOption[]>([]);
  const [statesLoading, setStatesLoading] = useState(true);
  const [citiesLoading, setCitiesLoading] = useState(false);
  const [geographyError, setGeographyError] = useState("");
  const selectedStateName = form.str("state");
  const selectedState = states.find((item) => item.name === selectedStateName);
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const countries = await loadGeography("countries");
        const india = countries.find((item) => item.code.toUpperCase() === "IN");
        if (!india) throw new Error("India is missing from the country master.");
        const options = await loadGeography("states", india.id);
        if (active) setStates(options);
      } catch (problem) {
        if (active) setGeographyError(errorText(problem));
      } finally {
        if (active) setStatesLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);
  useEffect(() => {
    let active = true;
    setCities([]);
    if (!selectedState) {
      setCitiesLoading(false);
      return () => { active = false; };
    }
    setCitiesLoading(true);
    void loadGeography("cities", selectedState.id).then((options) => {
      if (active) { setCities(options); setGeographyError(""); }
    }).catch((problem) => {
      if (active) setGeographyError(errorText(problem));
    }).finally(() => { if (active) setCitiesLoading(false); });
    return () => { active = false; };
  }, [selectedState?.id]);
  const submit = () => run(async () => {
    const trimmed = (key: string) => form.str(key).trim();
    const missing = [["legal_name", "Legal name"], ["industry", "Industry"], ["employees", "Employees"], ["address", "Address"], ["postal_code", "PIN code"]]
      .filter(([key]) => !trimmed(key!)).map(([, label]) => label);
    if (missing.length) throw new Error(`Fill in: ${missing.join(", ")}.`);
    if (!form.on("authorised")) throw new Error("Confirm that you are authorised to set up payroll.");
    const address = [trimmed("address"), trimmed("city"), trimmed("state"), trimmed("postal_code")].filter(Boolean).join(", ");
    await ctx.updateCompany({
      legal_name: trimmed("legal_name"), trade_name: trimmed("trade_name") || null,
      registered_address: address, registered_country_code: company?.registered_country_code ?? "IN",
      ...(company && company.website === undefined ? {} : {
        organization_type: trimmed("industry"), address_line1: trimmed("address"),
        city: trimmed("city") || null, state: trimmed("state") || null, postal_code: trimmed("postal_code"),
      }),
    });
    const { legal_name, trade_name, address: _address, postal_code, city, state, industry, ...choices } = form.data;
    await ctx.save("details", choices);
    // The head office becomes the first work location. The Locations step remains open if this is refused.
    if (ctx.snapshot?.locations === 0) {
      await api("/hrms/core/locations", { method: "POST", body: JSON.stringify({
        name: "Head office", city: trimmed("city") || null, state: trimmed("state") || null, country_code: "IN",
        address: trimmed("address").slice(0, 500), postal_code: trimmed("postal_code"), is_head_office: true,
      }) }).catch(() => undefined);
    }
    ctx.next();
  });

  return <section className="cs-step cs-details" aria-labelledby="cs-step-title">
    <div>
      <p className="cs-hello">Hello {ctx.firstName} · about 2 minutes</p>
      <h2 id="cs-step-title">Set up your company</h2>
      {error && <p className="cs-alert" role="alert">{error}</p>}
      <div className="cs-sections">
        <Section letter="A" title="Company">
          <div className="cs-grid cols-4">
            <Text form={form} name="legal_name" label="Legal name *" placeholder="As on PAN / incorporation certificate" wide />
            <Text form={form} name="trade_name" label="Display name" placeholder="On payslips" />
            <Select form={form} name="entity_type" label="Entity type *" />
            <Select form={form} name="industry" label="Industry *" />
            <Select form={form} name="employees" label="Employees *" />
            <Select form={form} name="contract_workers" label="Contract workers" />
            <Select form={form} name="establishment_type" label="Establishment type" />
          </div>
        </Section>
        <Section letter="B" title="Head office" hint="becomes your first work location">
          <div className="cs-grid cs-head-office-grid">
            <Text form={form} name="address" label="Address *" placeholder="Building, street, area" />
            <Text form={form} name="postal_code" label="PIN code *" />
            <label className="cs-field"><span>State</span>
              <select value={selectedStateName} disabled={statesLoading} onChange={(event) => {
                form.set("state", event.target.value);
                form.set("city", "");
              }}>
                <option value="">{statesLoading ? "Loading states…" : "Select state"}</option>
                {selectedStateName && !states.some((item) => item.name === selectedStateName) && <option value={selectedStateName}>{selectedStateName} · current value not in master</option>}
                {states.map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}
              </select>
            </label>
            <label className="cs-field"><span>City</span>
              <select value={form.str("city")} disabled={!selectedState || citiesLoading} onChange={(event) => form.set("city", event.target.value)}>
                <option value="">{citiesLoading ? "Loading cities…" : selectedState ? "Select city" : "Select state first"}</option>
                {form.str("city") && !cities.some((item) => item.name === form.str("city")) && <option value={form.str("city")}>{form.str("city")} · current value not in master</option>}
                {cities.map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}
              </select>
            </label>
          </div>
          {geographyError && <p className="cs-alert" role="alert">{geographyError}</p>}
        </Section>
        <Section letter="C" title="How you pay people" hint="decides which compliance steps you get">
          <Chips form={form} name="pay_practices" />
          <p className="cs-practice-summary" aria-live="polite">
            <strong>Adds to your setup:</strong>{" "}
            {setupAdditions.length ? setupAdditions.join(" · ") : <span>Select a pay practice to see relevant setup items.</span>}
          </p>
        </Section>
        <Section letter="D" title={`Payroll so far in FY ${financialYear()} *`}>
          <ChoiceCards form={form} name="payroll_history" label="Payroll history" />
          <div className="cs-grid cols-4">
            {form.matches("payroll_history", "Already paid salaries this year") && <Select form={form} name="last_month_paid" label="Last month paid elsewhere" />}
            <Select form={form} name="first_pay_run" label="First pay run here" />
          </div>
        </Section>
      </div>
      <div className="cs-consent"><Checks form={form} columns={1} items={[["authorised", "I'm the owner or authorised to set up payroll and statutory filings."]]} /></div>
      <div className="cs-create">
        <button type="button" className="cs-button is-primary" disabled={busy || !ctx.canEdit} onClick={submit}>{busy ? "Saving…" : "Create Company"}<ArrowRight size={13} aria-hidden="true" /></button>
        <span>Everything can be changed later in Settings.</span>
      </div>
    </div>
    <aside className="cs-info">
      <h3>Payroll that’s compliant from day one</h3>
      <p>Tell us how you pay people. Your answers are kept with each setup step.</p>
      <strong>What comes next</strong>
      <ul><li>Tax details and TAN</li><li>Locations and registrations</li><li>Pay cycle and salary components</li><li>PF, ESI, PT, LWF, minimum wages</li><li>Go-live: portal, employees, YTD import</li></ul>
      <a href="mailto:support@zefohr.com">Help: support@zefohr.com</a>
    </aside>
  </section>;
}

export function TaxStep({ ctx }: { ctx: StepContext }) {
  const form = useForm(ctx, "tax", {
    deductor_category: "Company", responsible_address: "Same as head office", default_regime: "New regime",
    tds_spread: "Evenly over remaining months", missing_id_rule: "Deduct at higher rate",
    include_previous_income: true, old_year_forms: true,
  });
  const [ids, setIds] = useState({ pan: "", tan: "" });
  const [responsiblePan, setResponsiblePan] = useState("");
  const { busy, error, run } = useAction();
  const present = ctx.company?.registration_present ?? {};
  const submit = () => run(async () => {
    const personalPan = responsiblePan.trim().toUpperCase();
    if (personalPan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(personalPan))
      throw new Error("Enter the personal PAN in the format AAAAA9999A.");
    if (personalPan && !ctx.sensitiveStorageReady)
      throw new Error("Personal PAN saving needs the company-setup database update before it can be stored securely.");
    const body: Record<string, string> = {};
    for (const key of ["pan", "tan"] as const) if (ids[key]) body[key] = ids[key];
    if (Object.keys(body).length) await ctx.updateCompany(body);
    await ctx.save("tax", form.data);
    if (personalPan) {
      await ctx.saveResponsiblePersonPan(personalPan);
      setResponsiblePan("");
    }
    ctx.next();
  });
  const identifier = (key: "pan" | "tan", label: string, example: string, pattern: RegExp) => <label className="cs-field"><span>{label}</span>
    <input value={ids[key]} maxLength={10} autoComplete="off" spellCheck={false} placeholder={present[key] ? "On file · enter to replace" : example}
      onChange={(event) => setIds({ ...ids, [key]: event.target.value.toUpperCase() })} />
    {ids[key] ? <small className={pattern.test(ids[key]) ? "is-ok" : "is-bad"}>{pattern.test(ids[key]) ? "✓ Valid format" : `Use the format ${example}`}</small>
      : present[key] ? <small className="is-ok">✓ Saved (hidden)</small> : null}
  </label>;

  return <StepShell ctx={ctx} title="Tax details" subtitle="Used on TDS challans, Form 138 (was 24Q) and Form 130 (was Form 16)." busy={busy} error={error} onSave={submit}>
    <Section letter="A" title="Deductor">
      <div className="cs-grid cols-4">
        {identifier("pan", "PAN", "AAAAA9999A", /^[A-Z]{5}[0-9]{4}[A-Z]$/)}
        {identifier("tan", "TAN", "AAAA99999A", /^[A-Z]{4}[0-9]{5}[A-Z]$/)}
        <Select form={form} name="deductor_category" label="Deductor category" />
        <ReadOnly label="TDS deposit" value="Not configured from a verified tax calendar" />
        <Text form={form} name="ao_area_code" label="AO area code" />
        <Text form={form} name="ao_type" label="AO type" />
        <Text form={form} name="range_code" label="Range code" />
        <Text form={form} name="ao_number" label="AO number" />
      </div>
      <Checks form={form} columns={1} items={[["separate_branch_numbers", "Separate TAN for some branches – map TAN to each location"]]} />
    </Section>
    <Section letter="B" title="Responsible person" hint="signs Form 130, named on returns">
      <div className="cs-grid cols-4">
        <Text form={form} name="responsible_name" label="Person" />
        <Text form={form} name="responsible_designation" label="Designation" />
        <Text form={form} name="responsible_father_name" label="Father's name" />
        <label className="cs-field"><span>Personal PAN</span>
          <input value={responsiblePan} maxLength={10} autoComplete="off" autoCapitalize="characters" spellCheck={false}
            placeholder={ctx.sensitive.responsible_person_pan ? "On file · enter to replace" : "AAAAA9999A"}
            onChange={(event) => setResponsiblePan(event.target.value.toUpperCase())} />
          {responsiblePan
            ? <small className={/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(responsiblePan) ? "is-ok" : "is-bad"}>
              {/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(responsiblePan) ? "✓ Valid format" : "Use the format AAAAA9999A"}
            </small>
            : ctx.sensitive.responsible_person_pan ? <small className="is-ok">✓ Saved securely (hidden)</small> : null}
          {!ctx.sensitiveStorageReady && <small className="is-bad">Secure PAN saving needs a workspace database update.</small>}
        </label>
        <Text form={form} name="responsible_mobile" label="Mobile" type="tel" placeholder="+91" />
        <div className="cs-span-2"><Text form={form} name="responsible_email" label="Email" type="email" placeholder="name@company.com" /></div>
        <Select form={form} name="responsible_address" label="Address" />
      </div>
    </Section>
    <Section letter="C" title="Income tax defaults">
      <div className="cs-grid cols-4">
        <Select form={form} name="default_regime" label="Default regime" />
        <Select form={form} name="tds_spread" label="TDS spread" />
        <Select form={form} name="missing_id_rule" label="No PAN given" />
        <ReadOnly label="Tax year" value={financialYear()} />
      </div>
      <Checks form={form} items={[["include_previous_income", "Include previous employer income declared by joiners"], ["old_year_forms", "Old-year corrections keep old forms (24Q, Form 16)"]]} />
    </Section>
    <SavedNote />
  </StepShell>;
}

const SavedNote = () => <p className="cs-note">PAN and TAN are saved to your company and never shown again. Other choices are recorded here and are not applied to payroll automatically yet.</p>;

const LOCATION_FIELDS: Array<[string, string, string?]> = [
  ["ptrc_number", "PTRC no."], ["ptec_number", "PTEC no."], ["esi_branch_code", "ESI branch code"], ["shops_number", "Shops and Est. no."],
  ["lwf_number", "LWF reg. no."], ["pf_code", "PF code", "Main code"], ["tax_account", "TAN used", "Main TAN"], ["factory_licence", "Factory licence", "If a factory"],
];
type HolidayCalendar = {
  id: string; code: string; name: string; calendar_year: number; optional_holiday_limit: number;
  status: "active" | "inactive"; locations: Array<{ id: string; name: string }>;
};
type MinimumWageZone = { id: string; state_name: string; zone_name: string; status: string; is_verified: boolean };
export function LocationsStep({ ctx }: { ctx: StepContext }) {
  const form = useForm(ctx, "locations");
  const [, navigate] = useLocation();
  const search = useSearch();
  const returnedLocation = new URLSearchParams(search).get("location");
  const extras = (form.data.by_location as Record<string, Row> | undefined) ?? {};
  const [locations, setLocations] = useState<Location[] | null>(null);
  const [holidayCalendars, setHolidayCalendars] = useState<HolidayCalendar[]>([]);
  const [minimumWageZones, setMinimumWageZones] = useState<MinimumWageZone[]>([]);
  const [calendarsLoading, setCalendarsLoading] = useState(true);
  const [calendarError, setCalendarError] = useState("");
  const [selected, setSelected] = useState("");
  const [loadError, setLoadError] = useState("");
  const { busy, error, run } = useAction();
  const load = () => listLocations().then((items) => {
    setLocations(items);
    setSelected((current) => returnedLocation && items.some((item) => item.id === returnedLocation)
      ? returnedLocation
      : current || items[0]?.id || "");
  }).catch((problem) => setLoadError(errorText(problem)));
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    let active = true;
    void api<{ calendar_schema_ready?: boolean; calendars?: HolidayCalendar[] }>("/hrms/work-schedule")
      .then((result) => {
        if (result.calendar_schema_ready === false) throw new Error("The holiday calendar master is waiting for its database update.");
        if (active) setHolidayCalendars((result.calendars ?? []).filter((calendar) => calendar.status === "active"));
      })
      .catch((problem) => { if (active) setCalendarError(errorText(problem)); })
      .finally(() => { if (active) setCalendarsLoading(false); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    let active = true;
    void api<{ items: MinimumWageZone[] }>("/hrms/company-setup/minimum-wage-rates")
      .then((result) => { if (active) setMinimumWageZones(result.items.filter((item) => item.status === "active" && item.is_verified)); })
      .catch((problem) => { if (active) setLoadError(errorText(problem)); });
    return () => { active = false; };
  }, []);
  const current = locations?.find((item) => item.id === selected);
  const extra = (id: string) => extras[id] ?? {};
  const setExtra = (key: string, value: string) => form.set("by_location", { ...extras, [selected]: { ...extra(selected), [key]: value } });
  const geoStateName = String(extra(selected).state ?? current?.state ?? "");
  const currentCalendar = holidayCalendars.find((calendar) => calendar.id === current?.holiday_calendar_id)
    ?? holidayCalendars.find((calendar) => calendar.locations.some((location) => location.id === selected));
  const legacyCalendarName = String(extra(selected).holiday_calendar ?? "");
  const legacyCalendar = holidayCalendars.find((calendar) =>
    calendar.name === legacyCalendarName || `${calendar.name} · ${calendar.calendar_year}` === legacyCalendarName);
  const selectedCalendarId = String(extra(selected).holiday_calendar_id ?? legacyCalendar?.id ?? currentCalendar?.id ?? "");
  const wageZones = [...new Set(minimumWageZones
    .filter((rate) => rate.state_name.trim().toLocaleLowerCase() === geoStateName.trim().toLocaleLowerCase())
    .map((rate) => rate.zone_name))].sort((a, b) => a.localeCompare(b));
  const missing = (value: unknown) => value ? String(value) : <span className="cs-tag is-bad">Missing</span>;
  const persist = (advance: boolean) => run(async () => {
    let calendarsAfterSave = holidayCalendars;
    for (const [id, values] of Object.entries(extras)) {
      if (["address", "state", "city", "timezone"].some((field) => Object.hasOwn(values, field))) {
        const patch: Record<string, string | null> = {};
        for (const field of ["address", "state", "city", "timezone"] as const) {
          if (Object.hasOwn(values, field)) patch[field] = String(values[field] ?? "").trim() || null;
        }
        const updated = await api<Location>(`/hrms/core/locations/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
        setLocations((items) => items?.map((item) => item.id === id ? { ...item, ...updated } : item) ?? null);
      }
      const assignedCalendar = calendarsAfterSave.find((calendar) => calendar.locations.some((location) => location.id === id));
      const calendarId = String(values.holiday_calendar_id
        ?? (id === selected ? selectedCalendarId : locations?.find((location) => location.id === id)?.holiday_calendar_id)
        ?? assignedCalendar?.id ?? "");
      if (!calendarId) continue;
      const calendar = calendarsAfterSave.find((item) => item.id === calendarId && item.status === "active");
      if (!calendar) throw new Error("The selected holiday calendar is no longer active. Reload the locations step and choose another.");
      if (calendar.locations.some((location) => location.id === id)) continue;
      const locationIds = [...new Set([...calendar.locations.map((location) => location.id), id])];
      await api(`/hrms/work-schedule/calendars/${calendar.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          code: calendar.code, name: calendar.name, calendar_year: calendar.calendar_year,
          optional_holiday_limit: calendar.optional_holiday_limit, location_ids: locationIds, status: calendar.status,
        }),
      });
      calendarsAfterSave = calendarsAfterSave.map((item) => item.id === calendar.id
        ? { ...item, locations: [...item.locations, { id, name: locations?.find((location) => location.id === id)?.name ?? "" }] }
        : item);
    }
    setHolidayCalendars(calendarsAfterSave);
    const savedByLocation = Object.fromEntries(Object.entries(extras).map(([id, values]) => {
      const { address: _address, state: _state, city: _city, timezone: _timezone, ...registrationValues } = values;
      return [id, registrationValues];
    }));
    await ctx.save("locations", { ...form.data, by_location: savedByLocation });
    if (advance) ctx.next();
  });
  const submit = () => persist(true);
  const updateLocation = () => persist(false);
  const cancelLocationChanges = () => {
    if (!current) return;
    const saved = (ctx.settings.locations?.by_location as Record<string, Row> | undefined)?.[selected] ?? {};
    form.set("by_location", {
      ...extras,
      [selected]: {
        ...saved,
        address: current.address ?? "",
        state: current.state ?? "",
        city: current.city ?? "",
        timezone: current.timezone ?? "Asia/Kolkata",
      },
    });
  };

  const addLocation = () => {
    const params = new URLSearchParams({ create: "1", setupReturn: "locations" });
    if (selected) params.set("selected", selected);
    const companyId = ctx.company?.id ?? current?.company_id;
    if (companyId) params.set("company", companyId);
    navigate(`/locations?${params}`);
  };

  return <StepShell ctx={ctx} title="Locations and registrations" subtitle="A location's state and zone decide PT, LWF, minimum wages, ESI branch and holidays." busy={busy} error={error || loadError} onSave={submit} showSkip={false}
    extra={<><Link className="cs-button" href="/imports/locations">Import</Link><button type="button" className="cs-button is-primary" onClick={addLocation}>+ Location</button></>}>
    <section className="cs-section cs-locations-list" aria-labelledby="cs-locations-title">
      <header><div><h3 id="cs-locations-title">Your locations</h3><small>Use + Location to add one, Edit to change its address and rules. Registration numbers are entered below.</small></div>
        <span className="cs-location-count">{locations?.length ?? 0} {locations?.length === 1 ? "location" : "locations"}{locations && ` · ${locations.reduce((sum, item) => sum + (item.employee_count ?? 0), 0)} staff`}</span>
      </header>
      <div className="cs-table-wrap"><table className="cs-table cs-location-table">
      <thead><tr><th scope="col">Location</th><th scope="col">State · MW zone</th><th scope="col">PT reg.</th><th scope="col">LWF</th><th scope="col">ESI branch</th><th scope="col">Shops and Est.</th><th scope="col">TAN</th><th scope="col">Staff</th><th scope="col"><span className="cs-sr-only">Actions</span></th></tr></thead>
      <tbody>
        {locations === null && <tr><td colSpan={9}>Loading locations…</td></tr>}
        {locations?.length === 0 && <tr><td colSpan={9}>No work locations yet. Use + Location to add one in Work Locations.</td></tr>}
        {locations?.map((item) => <tr key={item.id} className={item.id === selected ? "is-selected" : ""}>
          <th scope="row"><button type="button" className="cs-link" aria-pressed={item.id === selected} onClick={() => setSelected(item.id)}>{item.name}</button></th>
          <td>{String(extra(item.id).state ?? item.state ?? "—")}{extra(item.id).zone ? ` · ${extra(item.id).zone}` : ""}</td>
          <td>{missing(extra(item.id).ptrc_number)}</td><td>{String(extra(item.id).lwf_number || "—")}</td>
          <td>{missing(extra(item.id).esi_branch_code)}</td><td>{String(extra(item.id).shops_number || "—")}</td><td>{String(extra(item.id).tax_account || "Main")}</td>
          <td>{item.employee_count ?? 0}</td><td><button type="button" className="cs-link" onClick={() => setSelected(item.id)}>{item.id === selected ? "Editing" : "Edit"}</button></td>
        </tr>)}
      </tbody>
      </table></div>
    </section>
    {current && <section className="cs-section cs-editor cs-location-editor" aria-label={`${current.name} location details and registrations`}>
      <header className="cs-location-editor-head"><div className="cs-location-editor-title"><i aria-hidden="true"><Pencil size={12} /></i><div><h3>{current.name}</h3><small>{geoStateName || "State not set"}{extra(selected).zone ? ` · Minimum wage ${String(extra(selected).zone)}` : ""}</small></div></div></header>
      <div className="cs-location-fields">
        <h4>Location details</h4>
        <div className="cs-grid cols-4">
        <label className="cs-field is-wide"><span>Address</span><input maxLength={500} value={String(extra(selected).address ?? current.address ?? "")} onChange={(event) => setExtra("address", event.target.value)} /></label>
        <label className="cs-field"><span>Minimum wage zone</span><select value={String(extra(selected).zone ?? "")} onChange={(event) => setExtra("zone", event.target.value)}>
          <option value="">{wageZones.length ? "Select zone" : "Add a zone in Minimum wages first"}</option>
          {String(extra(selected).zone ?? "") && !wageZones.includes(String(extra(selected).zone)) && <option value={String(extra(selected).zone)}>{String(extra(selected).zone)} · saved</option>}
          {wageZones.map((zone) => <option key={zone}>{zone}</option>)}
        </select></label>
        <label className="cs-field"><span>Holiday calendar</span>
          <select value={selectedCalendarId} disabled={calendarsLoading || Boolean(calendarError)} onChange={(event) => setExtra("holiday_calendar_id", event.target.value)}>
            <option value="">{calendarsLoading ? "Loading calendars…" : calendarError ? "Calendar master unavailable" : holidayCalendars.length ? "Select calendar" : "No active calendars"}</option>
            {selectedCalendarId && !holidayCalendars.some((calendar) => calendar.id === selectedCalendarId) && <option value={selectedCalendarId}>{legacyCalendarName || "Saved calendar"} · unavailable</option>}
            {holidayCalendars.map((calendar) => <option key={calendar.id} value={calendar.id}>{calendar.name} · {calendar.calendar_year}</option>)}
          </select>
        </label>
        </div>
      </div>
      <div className="cs-location-fields">
        <h4>Statutory registrations</h4>
        <div className="cs-grid cols-4">
          {LOCATION_FIELDS.map(([key, label, placeholder]) => <label className="cs-field" key={key}><span>{label}</span>
            <input value={String(extra(selected)[key] ?? "")} placeholder={placeholder} maxLength={80} onChange={(event) => setExtra(key, event.target.value)} /></label>)}
        </div>
      </div>
      {(!extra(selected).ptrc_number || !extra(selected).esi_branch_code) &&
        <p className="cs-alert cs-location-alert">Payroll can run, but filings can’t: PT and ESI filings for {current.name} need the missing registration numbers.</p>}
      <footer className="cs-location-editor-actions">
        <button type="button" className="cs-button" disabled={busy} onClick={cancelLocationChanges}>Cancel</button>
        <button type="button" className="cs-button is-primary" disabled={busy || !ctx.canEdit} onClick={updateLocation}>Update</button>
      </footer>
    </section>}
    {calendarError && <p className="cs-note" role="status">Could not load holiday calendars: {calendarError}</p>}
  </StepShell>;
}
