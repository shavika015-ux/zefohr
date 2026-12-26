import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateEmployeePayrollAmounts,calculateProratedPayrollAmounts,calculateSalaryBreakdown,
  validateSalaryStructureFormulas,
  type SalaryCalculationLine,
} from "./salary-structure-calculator.js";
import {
  employeePayStructureSchema,salaryStructureCreateSchema,salaryStructurePreviewSchema,
} from "./payroll.schema.js";

const lines:SalaryCalculationLine[]=[
  {component_code:"basic",component_name:"Basic",component_type:"earning",calculation_method:"fixed_monthly",fixed_monthly_amount:"30000"},
  {component_code:"hra",component_name:"House rent allowance",component_type:"earning",calculation_method:"formula",formula:"[basic] * 0.4"},
  {component_code:"employer_pf",component_name:"Employer contribution",component_type:"employer_contribution",calculation_method:"percent_of_ctc",percent_of_ctc:"12"},
];

test("monthly CTC preview calculates fixed, formula, and percentage lines",()=>{
  const result=calculateSalaryBreakdown(600000,lines);
  assert.equal(result.monthly_ctc,"50000.00");
  assert.equal(result.total_allocated_monthly,"48000.00");
  assert.equal(result.unallocated_monthly,"2000.00");
  assert.equal(result.over_allocated,false);
  assert.deepEqual(result.lines.map(line=>line.monthly_amount),["30000.00","12000.00","6000.00"]);
  assert.deepEqual(result.lines.map(line=>line.annual_amount),["360000.00","144000.00","72000.00"]);
});

test("payroll prefill sums employee earnings and deductions but excludes employer contributions",()=>{
  const result=calculateEmployeePayrollAmounts(600000,[
    ...lines,
    {component_code:"employee_pf",component_name:"Employee PF",component_type:"deduction",
      calculation_method:"formula",formula:"[basic] * 0.06"},
  ]);
  assert.equal(result.gross_amount,"42000.00");
  assert.equal(result.deductions_amount,"1800.00");
  assert.equal(result.net_amount,"40200.00");
  assert.equal(result.monthly_ctc,"50000.00");
  assert.deepEqual(result.lines.map(line=>line.monthly_amount),["30000.00","12000.00","6000.00","1800.00"]);
});

test("reimbursement components remain separate from gross payroll earnings",()=>{
  const result=calculateEmployeePayrollAmounts(120000,[
    {component_code:"base",component_name:"Base pay",component_type:"earning",
      calculation_method:"fixed_monthly",fixed_monthly_amount:"9000"},
    {component_code:"expense_reimbursement",component_name:"Expense reimbursement",component_type:"reimbursement",
      calculation_method:"fixed_monthly",fixed_monthly_amount:"500"},
  ]);
  assert.equal(result.gross_amount,"9000.00");
  assert.equal(result.lines.length,2);
  assert.equal(result.lines[1]?.component_type,"reimbursement");
});

test("payroll prefill rejects salary templates allocated above the employee CTC",()=>{
  assert.throws(()=>calculateEmployeePayrollAmounts(160000,[
    {component_code:"salary",component_name:"Salary",component_type:"earning",
      calculation_method:"fixed_monthly",fixed_monthly_amount:"100000"},
  ]),/allocates more than this employee/);
});

test("working-day proration applies recorded advance recoveries after salary components",()=>{
  const base=calculateEmployeePayrollAmounts(600000,[
    ...lines,
    {component_code:"employee_pf",component_name:"Employee PF",component_type:"deduction",
      calculation_method:"formula",formula:"[basic] * 0.06"},
  ]);
  const result=calculateProratedPayrollAmounts(base,18,20,"500.00");
  assert.equal(result.gross_amount,"37800.00");
  assert.equal(result.salary_deductions_amount,"1620.00");
  assert.equal(result.additional_deductions_amount,"500.00");
  assert.equal(result.deductions_amount,"2120.00");
  assert.equal(result.net_amount,"35680.00");
  assert.equal(result.lines[0]?.payroll_amount,"27000.00");
});

test("component rounding and paid-day proration rules apply per salary line",()=>{
  const base=calculateEmployeePayrollAmounts(48000,[
    {
      component_code:"basic",component_name:"Basic",component_type:"earning",
      calculation_method:"fixed_monthly",fixed_monthly_amount:"1000.50",
      rounding_rule:"nearest_rupee",prorate_by_paid_days:false,
    },
    {
      component_code:"allowance",component_name:"Allowance",component_type:"earning",
      calculation_method:"fixed_monthly",fixed_monthly_amount:"1000.50",
      rounding_rule:"exact_paise",prorate_by_paid_days:true,
    },
  ]);
  const result=calculateProratedPayrollAmounts(base,15,30,"0.00");
  assert.equal(result.gross_amount,"1501.25");
  assert.deepEqual(result.lines.map(line=>line.payroll_amount),["1001.00","500.25"]);
});

test("working-day proration blocks deductions above the final gross",()=>{
  const base=calculateEmployeePayrollAmounts(600000,[
    {component_code:"basic",component_name:"Basic",component_type:"earning",
      calculation_method:"fixed_monthly",fixed_monthly_amount:"30000"},
  ]);
  assert.throws(()=>calculateProratedPayrollAmounts(base,1,20,"40000.00"),/exceed prorated gross/);
});

test("formula parser rejects forward references, unknown names, unsafe syntax, and division by zero",()=>{
  assert.throws(()=>validateSalaryStructureFormulas([
    {...lines[1]!},{...lines[0]!},
  ]),/earlier component/);
  assert.throws(()=>calculateSalaryBreakdown(600000,[{
    ...lines[0]!,calculation_method:"formula",fixed_monthly_amount:null,formula:"process.exit()",
  }]),/Unknown formula name|Unsupported formula character/);
  assert.throws(()=>calculateSalaryBreakdown(600000,[{
    ...lines[0]!,calculation_method:"formula",fixed_monthly_amount:null,formula:"CTC / 0",
  }]),/divides by zero/);
  assert.throws(()=>calculateSalaryBreakdown(600000,[{
    ...lines[0]!,calculation_method:"formula",fixed_monthly_amount:null,formula:"9".repeat(120),
  }]),/exceeds the supported monthly amount/);
});

test("salary structure input requires an employee-defined template and valid component lines",()=>{
  const base={
    company_id:"10000000-0000-4000-8000-000000000001",
    grade_id:"20000000-0000-4000-8000-000000000001",
    employment_type:null,
    code:"g5_standard",name:"G5 Standard",description:null,currency_code:"INR",
    status:"draft",effective_from:null,effective_to:null,
  };
  assert.equal(salaryStructureCreateSchema.safeParse({...base,lines:[]}).success,true);
  assert.equal(salaryStructureCreateSchema.safeParse({...base,status:"active",lines:[]}).success,false);
  assert.equal(salaryStructureCreateSchema.safeParse({
    ...base,grade_id:null,employment_type:"full_time",code:"full_time",lines:[],
  }).success,true);
  assert.equal(salaryStructureCreateSchema.safeParse({
    ...base,employment_type:"contractor",lines:[],
  }).success,false);
  assert.equal(salaryStructureCreateSchema.safeParse({...base,lines:[{
    pay_component_id:"30000000-0000-4000-8000-000000000001",display_order:1,
    calculation_method:"formula",formula:"[basic] * 0.4",
  }]}).success,true);
  assert.equal(salaryStructurePreviewSchema.safeParse({
    company_id:base.company_id,annual_ctc:"600000",
    lines:[{pay_component_id:"bad-id",display_order:1,calculation_method:"fixed_monthly",fixed_monthly_amount:"1"}],
  }).success,false);
  assert.equal(employeePayStructureSchema.safeParse({
    pay_group_id:null,salary_structure_id:null,annual_salary:"1000000",
  }).success,false);
  assert.equal(employeePayStructureSchema.safeParse({
    pay_group_id:null,salary_structure_id:null,annual_ctc:"600000",
  }).success,true);
  assert.equal(employeePayStructureSchema.safeParse({
    pay_group_id:null,salary_structure_id:null,annual_ctc:"0",
  }).success,false);
});
