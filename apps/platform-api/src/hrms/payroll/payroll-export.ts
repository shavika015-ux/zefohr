import { moneyToPaise, paiseToMoney } from "./payroll.schema.js";

export type PayrollStatementEntry={
  employee_code:string;
  full_name:string;
  department_name:string|null;
  gross_amount:string;
  deductions_amount:string;
  net_amount:string;
  currency:"INR";
};

const csvCell=(value:unknown)=>{
  const raw=value===null||value===undefined?"":String(value);
  const safe=/^[=+\-@\t\r]/.test(raw)?`'${raw}`:raw;
  return `"${safe.replace(/"/g,'""')}"`;
};

export function buildPayrollStatementCsv(
  periodStart:string,
  periodEnd:string,
  entries:PayrollStatementEntry[],
){
  let grossTotal=0n;
  let deductionTotal=0n;
  let netTotal=0n;
  const rows=entries.map((entry)=>{
    grossTotal+=moneyToPaise(entry.gross_amount);
    deductionTotal+=moneyToPaise(entry.deductions_amount);
    netTotal+=moneyToPaise(entry.net_amount);
    return [
      periodStart,periodEnd,entry.employee_code,entry.full_name,entry.department_name,
      entry.currency,entry.gross_amount,entry.deductions_amount,entry.net_amount,
    ];
  });
  rows.push([
    periodStart,periodEnd,"TOTAL","All employees",null,"INR",
    paiseToMoney(grossTotal),paiseToMoney(deductionTotal),paiseToMoney(netTotal),
  ]);
  const columns=[
    "period_start","period_end","employee_code","employee_name","department",
    "currency","gross_amount","deductions_amount","net_amount",
  ];
  return "\uFEFF"+[
    columns.map(csvCell).join(","),
    ...rows.map((row)=>row.map(csvCell).join(",")),
  ].join("\r\n");
}
