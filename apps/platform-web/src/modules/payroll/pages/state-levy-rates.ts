/** Indian states and union territories with the codes used on state levy rules. */
const STATES: Array<[string, string]> = [
  ["AN", "Andaman and Nicobar Islands"], ["AP", "Andhra Pradesh"], ["AR", "Arunachal Pradesh"], ["AS", "Assam"], ["BR", "Bihar"],
  ["CH", "Chandigarh"], ["CG", "Chhattisgarh"], ["DH", "Dadra and Nagar Haveli and Daman and Diu"], ["DL", "Delhi"], ["GA", "Goa"],
  ["GJ", "Gujarat"], ["HR", "Haryana"], ["HP", "Himachal Pradesh"], ["JK", "Jammu and Kashmir"], ["JH", "Jharkhand"],
  ["KA", "Karnataka"], ["KL", "Kerala"], ["LA", "Ladakh"], ["LD", "Lakshadweep"], ["MP", "Madhya Pradesh"], ["MH", "Maharashtra"],
  ["MN", "Manipur"], ["ML", "Meghalaya"], ["MZ", "Mizoram"], ["NL", "Nagaland"], ["OD", "Odisha"], ["PY", "Puducherry"],
  ["PB", "Punjab"], ["RJ", "Rajasthan"], ["SK", "Sikkim"], ["TN", "Tamil Nadu"], ["TS", "Telangana"], ["TR", "Tripura"],
  ["UP", "Uttar Pradesh"], ["UK", "Uttarakhand"], ["WB", "West Bengal"],
];
export const stateOptions = STATES;
const plain = (value: string) => value.toLowerCase().replace(/&/g, "and").replace(/[^a-z]/g, "");
const byName = new Map(STATES.flatMap(([code, name]) => [[plain(name), code], [plain(code), code]]));
for (const [alias, code] of [["newdelhi", "DL"], ["nctofdelhi", "DL"], ["orissa", "OD"], ["or", "OD"], ["pondicherry", "PY"], ["tg", "TS"], ["ct", "CG"], ["ut", "UK"]] as const) byName.set(alias, code);

/** Locations store a state's name and rules store its code, so both are read through here. */
export const stateCode = (value: string | null | undefined) => value ? byName.get(plain(value)) ?? value.trim().toUpperCase() : "";
export const stateName = (value: string | null | undefined) => STATES.find(([code]) => code === stateCode(value))?.[1] ?? value ?? "";

export type LevyType = "professional_tax" | "lwf";
type StandardSlab = { up_to: string; amount: string; special?: string };
export type PtStandard = {
  period: "monthly" | "half_yearly"; from: string; locality?: string; specialMonth?: number;
  everyone?: StandardSlab[]; men?: StandardSlab[]; women?: StandardSlab[]; note: string;
};
export type LwfStandard = {
  frequency: "monthly" | "half_yearly" | "yearly"; months: number[]; from: string; due: string; wageLimit?: string;
  employee: { amount?: string; rate?: string; maximum?: string }; employer: { amount?: string; rate?: string; maximum?: string }; note: string;
};

// Published rates as read in December 2026. They only fill the form: a person checks and saves them.
export const RATE_SOURCES: Record<LevyType, string> = {
  professional_tax: "https://navorahr.com/blog/professional-tax-slab-2026-27",
  lwf: "https://www.incorpx.io/blog/labour-welfare-fund-state-wise-rates-due-dates",
};
const FROM_APRIL = "The start date is this financial year; change it if you need earlier months.";
const PT: Record<string, PtStandard | "none"> = {
  DL: "none", HR: "none", UP: "none", RJ: "none", UK: "none", HP: "none", CH: "none", JK: "none", LA: "none", AR: "none",
  MH: { period: "monthly", from: "2026-04-01", specialMonth: 2, note: `Women pay nothing up to ₹25,000. The top slab is ₹300 in February. ${FROM_APRIL}`,
    men: [{ up_to: "7500", amount: "0" }, { up_to: "10000", amount: "175" }, { up_to: "", amount: "200", special: "300" }],
    women: [{ up_to: "25000", amount: "0" }, { up_to: "", amount: "200", special: "300" }] },
  KA: { period: "monthly", from: "2026-04-01", specialMonth: 2, note: `Applies from ₹25,000 a month, with ₹300 in February. ${FROM_APRIL}`,
    everyone: [{ up_to: "24999.99", amount: "0" }, { up_to: "", amount: "200", special: "300" }] },
  GJ: { period: "monthly", from: "2026-04-01", note: FROM_APRIL, everyone: [{ up_to: "12000", amount: "0" }, { up_to: "", amount: "200" }] },
  TS: { period: "monthly", from: "2026-04-01", note: FROM_APRIL,
    everyone: [{ up_to: "15000", amount: "0" }, { up_to: "20000", amount: "150" }, { up_to: "", amount: "200" }] },
  WB: { period: "monthly", from: "2026-10-01", note: "New slabs from 1 October 2026. For April to September 2026, add a separate rule with the earlier slabs.",
    everyone: [{ up_to: "20000", amount: "0" }, { up_to: "30000", amount: "100" }, { up_to: "50000", amount: "140" }, { up_to: "100000", amount: "170" }, { up_to: "", amount: "208" }] },
  TN: { period: "half_yearly", from: "2026-04-01", locality: "Chennai", note: `Greater Chennai rates on half-yearly income. Other local bodies set their own. ${FROM_APRIL}`,
    everyone: [{ up_to: "21000", amount: "0" }, { up_to: "30000", amount: "180" }, { up_to: "45000", amount: "425" }, { up_to: "60000", amount: "930" }, { up_to: "75000", amount: "1025" }, { up_to: "", amount: "1250" }] },
};
const ALL_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const LWF: Record<string, LwfStandard | "none"> = {
  UP: "none", BR: "none", RJ: "none", JH: "none",
  MH: { frequency: "half_yearly", months: [6, 12], from: "2024-03-18", due: "15 Jul, 15 Jan", employee: { amount: "25" }, employer: { amount: "75" }, note: "In force since 18 March 2024." },
  KA: { frequency: "yearly", months: [12], from: "2025-01-10", due: "15 Jan", employee: { amount: "50" }, employer: { amount: "100" }, note: "In force since 10 January 2025." },
  GJ: { frequency: "half_yearly", months: [6, 12], from: "2026-04-01", due: "15 Jul, 15 Jan", employee: { amount: "6" }, employer: { amount: "12" }, note: FROM_APRIL },
  TN: { frequency: "yearly", months: [12], from: "2026-04-01", due: "31 Jan", employee: { amount: "20" }, employer: { amount: "40" }, note: `Managers and supervisors above ₹15,000 a month are excluded. ${FROM_APRIL}` },
  TS: { frequency: "yearly", months: [12], from: "2026-04-01", due: "31 Jan", employee: { amount: "2" }, employer: { amount: "5" }, note: `Sources differ on Telangana amounts, so check these carefully. ${FROM_APRIL}` },
  WB: { frequency: "half_yearly", months: [6, 12], from: "2024-01-01", due: "15 Jul, 15 Jan", employee: { amount: "3" }, employer: { amount: "30" }, note: "Employer share raised to ₹30 from 1 January 2024." },
  HR: { frequency: "monthly", months: ALL_MONTHS, from: "2026-01-01", due: "Monthly", employee: { rate: "0.2", maximum: "35" }, employer: { rate: "0.4", maximum: "70" }, note: "0.2% of wages up to ₹35; the employer pays twice the employee share." },
  DL: { frequency: "half_yearly", months: [6, 12], from: "2026-04-01", due: "15 Jul, 15 Jan", employee: { amount: "0.75" }, employer: { amount: "2.25" }, note: FROM_APRIL },
};
export const ptStandard = (state: string) => PT[stateCode(state)];
export const lwfStandard = (state: string) => LWF[stateCode(state)];

export type LevyRule = { state_code: string | null; status: string; effective_from: string | null; effective_to: string | null };
export const today = () => new Date().toLocaleDateString("en-CA");
export const appliesToday = (rule: LevyRule) => rule.status === "active"
  && (!rule.effective_from || rule.effective_from.slice(0, 10) <= today()) && (!rule.effective_to || rule.effective_to.slice(0, 10) >= today());

/** The key a state's choices are saved under in company setup. */
export const stateKey = (state: string) => state.trim().replace(/[^A-Za-z0-9]+/g, "_").slice(0, 80);
type Option = { id: string; master_key: string; code: string };
/** States that levy the tax but have no rule in force today. */
export function statesWithoutRates(type: LevyType, states: string[], coveredCodes: string[], byState: Record<string, Record<string, unknown>>, options: Option[]) {
  const field = type === "lwf" ? "lwf_frequency" : "pt_deducted";
  return states.filter((state) => {
    const chosen = String(byState[stateKey(state)]?.[field] ?? "");
    const notLevied = chosen === "not_levied" || options.some((option) => option.id === chosen && option.code === "not_levied"
      && option.master_key === `company-setup:pt-lwf:${field}`);
    return !notLevied && !coveredCodes.includes(stateCode(state));
  });
}
