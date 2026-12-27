import { Link, useLocation } from "wouter";
import { financialYear } from "./steps-company";
import { Checks, Section, Select, StepShell, Text, useAction, useForm, type StepContext } from "./ui";

export function EmployeesStep({ ctx }: { ctx: StepContext }) {
  const form = useForm(ctx, "employees", { shift: true, leave_policy: true, holiday_calendar: true, salary_template: true, reporting_manager: true });
  const { busy, error, run } = useAction();
  const submit = () => run(async () => { await ctx.save("employees", form.data); ctx.next(); });
  return <StepShell ctx={ctx} title="Employees" subtitle="Bring everyone in. Every employee needs a shift, week off, leave policy and salary template." busy={busy} error={error} onSave={submit}>
    <Section letter="A" title="How do you want to add employees?">
      <div className="cs-add-cards">{form.optionList("add_method").map((option) => <article key={option.id} className={option.code === "excel" ? "is-recommended" : ""}>
        <h4>{option.name}{option.code === "excel" && <span className="cs-tag">Recommended</span>}</h4>
        {option.description && <p>{option.description}</p>}
        {option.code === "excel" && <Link className="cs-button is-primary" href="/upload">Open import</Link>}
        {option.code === "one_by_one" && <Link className="cs-button" href="/employees/new">Add employee</Link>}
        {option.code === "invite" && <><button type="button" className="cs-button" disabled>Send invites</button><small>Not available yet</small></>}
      </article>)}</div>
    </Section>
    <Section letter="B" title="Progress">
      <table className="cs-table"><tbody>
        <tr><th scope="row">Employees expected</th><td>{String(ctx.settings.details?.employees ?? "Not set")}</td><td>From company setup</td></tr>
        <tr><th scope="row">Employees added</th><td>{ctx.snapshot?.employees ?? "Could not verify"}</td><td><Link className="cs-link" href="/employees">View directory</Link></td></tr>
        <tr><th scope="row">Blocked</th><td>—</td><td><Link className="cs-link" href="/go-live-check">Open go-live check</Link></td></tr>
      </tbody></table>
    </Section>
    <Section letter="C" title="Assigned to every employee">
      <Checks form={form} items={[["shift", "Shift and weekly off"], ["holiday_calendar", "Holiday calendar by location"], ["leave_policy", "Leave policy"], ["salary_template", "Salary template and CTC"], ["identifiers", "PAN, UAN and bank"], ["reporting_manager", "Reporting manager and attendance approver"]]} />
    </Section>
  </StepShell>;
}

export function YtdStep({ ctx }: { ctx: StepContext }) {
  const [, navigate] = useLocation();
  const form = useForm(ctx, "ytd-import", { source: "Previous provider" });
  const { busy, error, run } = useAction();
  const submit = () => run(async () => { await ctx.save("ytd-import", form.data); navigate("/go-live-check"); });
  const fresh = ctx.settings.details?.payroll_history === "First payroll will be on ZefoHR" ||
    ctx.options.some((item) => item.code === "first_payroll" && item.id === ctx.settings.details?.payroll_history);
  const table = (headings: string[], message: string) => <div className="cs-table-wrap"><table className="cs-table"><thead><tr>{headings.map((heading) => <th key={heading}>{heading}</th>)}</tr></thead>
    <tbody><tr><td colSpan={headings.length}>{message}</td></tr></tbody></table></div>;
  return <StepShell ctx={ctx} last title="YTD import" subtitle={`Only for companies that already paid salaries this financial year (FY ${financialYear()}).`} busy={busy} error={error} onSave={submit}>
    {fresh && <p className="cs-note">You chose “First payroll will be on ZefoHR”, so there is nothing to import.</p>}
    <Section letter="A" title="Upload year-to-date figures">
      <div className="cs-grid cols-3">
        <Text form={form} name="months_covered" label="Months covered" placeholder="e.g. Apr – Nov" />
        <Select form={form} name="source" label="Source" />
        <label className="cs-field"><span>File</span><input type="file" disabled /></label>
      </div>
      <div className="cs-row-actions"><button type="button" className="cs-button" disabled>Download template</button><button type="button" className="cs-button" disabled>Upload file</button><span className="cs-note">Year-to-date upload is not available yet.</span></div>
    </Section>
    <Section letter="B" title="Preview">{table(["Employee", "Gross", "TDS", "PF", "ESI", "PT"], "Nothing uploaded yet.")}</Section>
    <Section letter="C" title="Reconciliation">{table(["Total", "Uploaded", "Previous provider", "Result"], "Totals are compared after an upload.")}</Section>
  </StepShell>;
}
