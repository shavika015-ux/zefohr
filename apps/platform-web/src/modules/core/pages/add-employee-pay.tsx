import { useEffect, useState } from "react";
import { api } from "../../../lib/api";

type StructureLine = {
  pay_component_id: string; display_order: number; calculation_method: "fixed_monthly" | "percent_of_ctc" | "formula";
  fixed_monthly_amount: string | null; percent_of_ctc: string | null; formula: string | null;
};
type Preview = {
  annual_ctc: string; monthly_ctc: string; unallocated_monthly: string; over_allocated: boolean;
  lines: { component_code: string; component_name: string; component_type: string; monthly_amount: string; annual_amount: string }[];
};
export type Breakup = { preview: Preview | null; basis: string[]; gross: string | null; message: string };

const PROMPT = "Choose a pay structure template and enter the annual CTC to see the component breakup.";
const money = (value: string | number) => Number(value).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const basisOf = (line: StructureLine) => line.calculation_method === "percent_of_ctc" ? `${Number(line.percent_of_ctc)}% of monthly CTC`
  : line.calculation_method === "formula" ? line.formula ?? "Formula" : "Fixed amount";

/** Uses the same Payroll preview calculation as the salary structure screen. */
export function usePayBreakup(structureId: string, annualCtc: string): Breakup {
  const [state, setState] = useState<Breakup>({ preview: null, basis: [], gross: null, message: PROMPT });
  useEffect(() => {
    setState({ preview: null, basis: [], gross: null, message: PROMPT });
    if (!structureId || !(Number(annualCtc) > 0)) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const structure = await api<{ company_id: string; lines: StructureLine[] }>(`/hrms/payroll/setup/salary-structures/${structureId}`);
        const lines = structure.lines.map(({ pay_component_id, display_order, calculation_method, fixed_monthly_amount, percent_of_ctc, formula }) =>
          ({ pay_component_id, display_order, calculation_method, fixed_monthly_amount, percent_of_ctc, formula }));
        const preview = await api<Preview>("/hrms/payroll/setup/salary-structures/preview", {
          method: "POST", body: JSON.stringify({ company_id: structure.company_id, annual_ctc: annualCtc.trim(), lines }),
        });
        const gross = preview.lines.filter((line) => line.component_type === "earning").reduce((sum, line) => sum + Number(line.monthly_amount), 0).toFixed(2);
        if (active) setState({ preview, basis: structure.lines.map(basisOf), gross, message: "" });
      } catch (problem) {
        if (active) setState({ preview: null, basis: [], gross: null, message: problem instanceof Error ? problem.message : "Could not calculate the breakup." });
      }
    }, 400);
    return () => { active = false; window.clearTimeout(timer); };
  }, [structureId, annualCtc]);
  return state;
}

/** Basic + DA as a share of gross earnings, or null when there is nothing to judge. */
export function wageShare({ preview, gross }: Breakup) {
  if (!preview || !(Number(gross) > 0)) return null;
  const wages = preview.lines.filter((line) => line.component_type === "earning" && /\b(basic|da|dearness)\b/i.test(`${line.component_name} ${line.component_code.replace(/_/g, " ")}`));
  return wages.length ? wages.reduce((sum, line) => sum + Number(line.monthly_amount), 0) / Number(gross) : null;
}

export function PayBreakup({ state }: { state: Breakup }) {
  const { preview, basis, message } = state;
  return <>
    <div className="ae-subhead"><h3>Component breakup</h3></div>
    <div className="ae-table"><table>
      <thead><tr><th>Component</th><th>Basis</th><th>Monthly (₹)</th><th>Annual (₹)</th></tr></thead>
      <tbody>
        {preview ? <>
          {preview.lines.map((line, index) => <tr key={line.component_code}><td>{line.component_name}</td><td>{basis[index]}</td><td>{money(line.monthly_amount)}</td><td>{money(line.annual_amount)}</td></tr>)}
          <tr><td><strong>Cost to company</strong></td><td /><td><strong>{money(preview.monthly_ctc)}</strong></td><td><strong>{money(preview.annual_ctc)}</strong></td></tr>
        </> : <tr><td colSpan={4} className="ae-empty">{message}</td></tr>}
      </tbody>
    </table></div>
    {preview?.over_allocated && <p className="ae-note">The components add up to more than the monthly CTC. Review the template.</p>}
    {preview && !preview.over_allocated && Number(preview.unallocated_monthly) > 0 && <p className="ae-note">₹{money(preview.unallocated_monthly)} a month is not allocated to any component.</p>}
  </>;
}
