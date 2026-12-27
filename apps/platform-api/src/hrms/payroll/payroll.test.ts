import assert from "node:assert/strict";
import test from "node:test";
import { ConflictException,ForbiddenException,NotFoundException } from "@nestjs/common";
import type { PlatformDatabase } from "../../database/platform-database.js";
import type { TenantDbService } from "../../database/tenant-db.service.js";
import {
  employeePayrollAdjustmentSchema,payrollBatchProcessSchema,payrollEntrySchema,payrollReviewSchema,
  payrollRunReversalSchema,
} from "./payroll.schema.js";
import {
  decryptEmployeeAnnualCtc,decryptEmployeePayrollAdjustment,decryptPayDetails,
  encryptEmployeeAnnualCtc,encryptEmployeePayrollAdjustment,encryptPayDetails,
} from "./payroll-crypto.js";
import {
  ensureCanLock, ensureCanReverseLockedRun, ensureDifferentApprover, isPayrollSuperAdmin,
  PayrollService, toIsoDate,
} from "./payroll.service.js";
import { buildPayrollStatementCsv } from "./payroll-export.js";
import { requiredModulesFor } from "../../security/authorization.js";

const userA = "a0000000-0000-4000-8000-000000000001";
const userB = "b0000000-0000-4000-8000-000000000002";
const tenant = "c0000000-0000-4000-8000-000000000003";
const entryId = "d0000000-0000-4000-8000-000000000004";

test("payroll input accepts fixed-point amounts and rejects unsafe fields", () => {
  const accepted = payrollEntrySchema.safeParse({
    employee_id: userA,
    gross_amount: "1200.50",
    deductions_amount: "100.25",
    note: "Reviewed",
  });
  assert.equal(accepted.success, true);
  assert.equal(payrollEntrySchema.safeParse({
    employee_id: userA,
    gross_amount: "100.00",
    deductions_amount: "101.00",
  }).success, false);
  assert.equal(payrollEntrySchema.safeParse({
    employee_id: userA,
    gross_amount: "100.00",
    deductions_amount: "1.00",
    salary_encrypted: "untrusted",
  }).success, false);
  assert.equal(payrollReviewSchema.safeParse({ decision: "request_changes" }).success, false);
  assert.equal(payrollBatchProcessSchema.safeParse({employee_ids:[userA]}).success,true);
  assert.equal(payrollBatchProcessSchema.safeParse({employee_ids:[userA,userA]}).success,false);
  assert.equal(employeePayrollAdjustmentSchema.safeParse({
    employee_id:userA,adjustment_type:"advance_recovery",amount:"300.00",description:"Advance recovery",
  }).success,true);
  assert.equal(employeePayrollAdjustmentSchema.safeParse({
    employee_id:userA,adjustment_type:"deduction",amount:"0.00",description:"Invalid amount",
  }).success,false);
  assert.equal(payrollRunReversalSchema.safeParse({
    reason:"Correcting the approved salary values",
    payment_not_sent_confirmed:true,
  }).success,true);
  assert.equal(payrollRunReversalSchema.safeParse({
    reason:"Too short",
    payment_not_sent_confirmed:true,
  }).success,false);
  assert.equal(payrollRunReversalSchema.safeParse({
    reason:"Correcting the approved salary values",
    payment_not_sent_confirmed:false,
  }).success,false);
});

test("pay details are encrypted and bound to the tenant and entry", () => {
  const original = process.env.HRMS_DATA_ENCRYPTION_KEY;
  process.env.HRMS_DATA_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  try {
    const details = {
      gross_amount: "1200.50",
      deductions_amount: "100.25",
      net_amount: "1100.25",
      currency: "INR" as const,
      note: "Confidential",
    };
    const encrypted = encryptPayDetails(tenant, entryId, details);
    assert.notEqual(encrypted.ciphertext.toString("utf8"), JSON.stringify(details));
    assert.deepEqual(decryptPayDetails(tenant, entryId, encrypted), details);
    assert.throws(() => decryptPayDetails(userB, entryId, encrypted));
    assert.throws(() => decryptPayDetails(tenant, userA, encrypted));
  } finally {
    if (original === undefined) delete process.env.HRMS_DATA_ENCRYPTION_KEY;
    else process.env.HRMS_DATA_ENCRYPTION_KEY = original;
  }
});

test("employee CTC is encrypted and bound to its tenant and employee",()=>{
  const original=process.env.HRMS_DATA_ENCRYPTION_KEY;
  process.env.HRMS_DATA_ENCRYPTION_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  try{
    const encrypted=encryptEmployeeAnnualCtc(tenant,userA,"600000.00");
    assert.equal(encrypted.ciphertext.toString("utf8").includes("600000"),false);
    assert.equal(decryptEmployeeAnnualCtc(tenant,userA,encrypted),"600000.00");
    assert.throws(()=>decryptEmployeeAnnualCtc(userB,userA,encrypted));
    assert.throws(()=>decryptEmployeeAnnualCtc(tenant,userB,encrypted));
  }finally{
    if(original===undefined)delete process.env.HRMS_DATA_ENCRYPTION_KEY;
    else process.env.HRMS_DATA_ENCRYPTION_KEY=original;
  }
});

test("employee payroll adjustment amounts and descriptions are encrypted and context-bound",()=>{
  const original=process.env.HRMS_DATA_ENCRYPTION_KEY;
  process.env.HRMS_DATA_ENCRYPTION_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const adjustmentId="e0000000-0000-4000-8000-000000000005";
  try{
    const details={amount:"2500.00",description:"Advance repayment"};
    const encrypted=encryptEmployeePayrollAdjustment(tenant,userA,adjustmentId,details);
    assert.equal(encrypted.ciphertext.toString("utf8").includes("2500"),false);
    assert.equal(encrypted.ciphertext.toString("utf8").includes("Advance"),false);
    assert.deepEqual(decryptEmployeePayrollAdjustment(tenant,userA,adjustmentId,encrypted),details);
    assert.throws(()=>decryptEmployeePayrollAdjustment(userB,userA,adjustmentId,encrypted));
    assert.throws(()=>decryptEmployeePayrollAdjustment(tenant,userB,adjustmentId,encrypted));
  }finally{
    if(original===undefined)delete process.env.HRMS_DATA_ENCRYPTION_KEY;
    else process.env.HRMS_DATA_ENCRYPTION_KEY=original;
  }
});

test("payroll key validation fails closed without echoing the invalid secret", () => {
  const original = process.env.HRMS_DATA_ENCRYPTION_KEY;
  const invalidSecret = "not-a-key-value";
  process.env.HRMS_DATA_ENCRYPTION_KEY = invalidSecret;
  try {
    assert.throws(
      () => encryptPayDetails(tenant, entryId, {
        gross_amount: "1.00",
        deductions_amount: "0.00",
        net_amount: "1.00",
        currency: "INR",
        note: null,
      }),
      (error: unknown) => {
        assert.equal((error as Error).message, "Payroll encryption is not configured correctly.");
        assert.equal((error as Error).message.includes(invalidSecret), false);
        return true;
      },
    );
  } finally {
    if (original === undefined) delete process.env.HRMS_DATA_ENCRYPTION_KEY;
    else process.env.HRMS_DATA_ENCRYPTION_KEY = original;
  }
});

test("payroll requires Core and Attendance entitlements", () => {
  assert.deepEqual(requiredModulesFor("payroll"), ["payroll", "hrms_core", "attendance"]);
  assert.deepEqual(requiredModulesFor("attendance"), ["attendance", "hrms_core"]);
  assert.deepEqual(requiredModulesFor("leave"), ["leave", "hrms_core"]);
  assert.deepEqual(requiredModulesFor("recruitment"), ["recruitment", "hrms_core"]);
});

test("payroll database dates remain ISO dates when PostgreSQL returns Date objects",()=>{
  assert.equal(toIsoDate(new Date("2026-11-01T00:00:00.000Z")),"2026-11-01");
  assert.equal(toIsoDate("2026-11-30"),"2026-11-30");
});

test("creating a payroll run still only opens the requested period without applying contribution rules",async()=>{
  const queries:Array<{sql:string;params:unknown[]}>=[];
  const tenantDb={
    withTenantTransaction:(work:(client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>})=>Promise<unknown>)=>
      work({query:async(sql,params=[])=>{
        queries.push({sql,params});
        return {rows:[{id:"run-one",period_start:"2026-11-01",period_end:"2026-11-30",status:"draft"}],rowCount:1};
      }}),
  } as unknown as TenantDbService;
  const parentDb={query:async()=>({rows:[],rowCount:1})} as unknown as PlatformDatabase;
  const run=await new PayrollService(tenantDb,parentDb).createRun({
    id:userA,tenantId:tenant,role:"owner",email:"owner@example.com",fullName:"Owner",
  },{period:"2026-11"},"");
  assert.equal(run.period_start,"2026-11-01");
  assert.equal(run.period_end,"2026-11-30");
  assert.equal(queries.length,1);
  assert.match(queries[0]!.sql,/INSERT INTO payroll_runs/);
  assert.doesNotMatch(queries[0]!.sql,/contribution|statutory/i);
});

test("payroll entry preview calculates assigned salary components from encrypted employee CTC",async()=>{
  const original=process.env.HRMS_DATA_ENCRYPTION_KEY;
  process.env.HRMS_DATA_ENCRYPTION_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const employeeId=userB;
  const structureId="e0000000-0000-4000-8000-000000000005";
  const companyId="f0000000-0000-4000-8000-000000000006";
  const encryptedCtc=encryptEmployeeAnnualCtc(tenant,employeeId,"600000.00");
  const auditQueries:Array<{sql:string;params:unknown[]}>=[];
  const tenantDb={
    withTenantTransaction:(work:(client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>})=>Promise<unknown>)=>
      work({query:async(sql)=>{
        if(sql.includes("FROM payroll_runs"))return {rows:[{
          id:"run-one",period_start:"2026-11-01",period_end:"2026-11-30",status:"draft",
        }],rowCount:1};
        if(sql.includes("FROM core_employees"))return {rows:[{
          id:employeeId,company_id:companyId,salary_structure_id:structureId,status:"active",
        }],rowCount:1};
        if(sql.includes("to_regclass('public.core_employee_pay_ctc')"))return {rows:[{ready:true}],rowCount:1};
        if(sql.includes("FROM core_employee_pay_ctc"))return {rows:[encryptedCtc],rowCount:1};
        if(sql.includes("FROM core_salary_structures s"))return {rows:[
          {id:structureId,code:"g1",name:"G1 Salary",currency_code:"INR",component_code:"basic",
            component_name:"Basic",component_type:"earning",calculation_method:"fixed_monthly",
            fixed_monthly_amount:"30000",percent_of_ctc:null,formula:null},
          {id:structureId,code:"g1",name:"G1 Salary",currency_code:"INR",component_code:"hra",
            component_name:"HRA",component_type:"earning",calculation_method:"formula",
            fixed_monthly_amount:null,percent_of_ctc:null,formula:"[basic] * 0.4"},
          {id:structureId,code:"g1",name:"G1 Salary",currency_code:"INR",component_code:"employer_pf",
            component_name:"Employer PF",component_type:"employer_contribution",calculation_method:"percent_of_ctc",
            fixed_monthly_amount:null,percent_of_ctc:"12",formula:null},
          {id:structureId,code:"g1",name:"G1 Salary",currency_code:"INR",component_code:"employee_pf",
            component_name:"Employee PF",component_type:"deduction",calculation_method:"formula",
            fixed_monthly_amount:null,percent_of_ctc:null,formula:"[basic] * 0.06"},
        ],rowCount:4};
        throw new Error(`Unexpected payroll preview query: ${sql}`);
      }}),
  } as unknown as TenantDbService;
  const parentDb={
    query:async(sql:string,params:unknown[]=[])=>{auditQueries.push({sql,params});return {rows:[],rowCount:1};},
  } as unknown as PlatformDatabase;
  try{
    const result=await new PayrollService(tenantDb,parentDb)
      .previewEntry(ownerForPayroll,"run-one",employeeId,"");
    assert.equal(result.gross_amount,"42000.00");
    assert.equal(result.deductions_amount,"1800.00");
    assert.equal(result.net_amount,"40200.00");
    assert.equal(result.salary_structure.name,"G1 Salary");
    assert.equal(result.lines.length,4);
    assert.equal(auditQueries[0].params[2],"hrms.payroll.entry.salary_structure_previewed");
    assert.equal(JSON.stringify(auditQueries).includes("600000"),false);
  }finally{
    if(original===undefined)delete process.env.HRMS_DATA_ENCRYPTION_KEY;
    else process.env.HRMS_DATA_ENCRYPTION_KEY=original;
  }
});

test("only Super Admin can use the audited payroll self-review override", () => {
  assert.throws(() => ensureDifferentApprover(userA, userA));
  assert.throws(() => ensureDifferentApprover(userA, userA, false));
  assert.doesNotThrow(() => ensureDifferentApprover(userA, userA, true));
  assert.doesNotThrow(() => ensureDifferentApprover(userA, userB));
  assert.equal(isPayrollSuperAdmin({ role: "owner", activeRoleCode: null }), true);
  assert.equal(isPayrollSuperAdmin({ role: "payroll_admin", activeRoleCode: "super_admin" }), true);
  assert.equal(isPayrollSuperAdmin({ role: "payroll_admin", activeRoleCode: "payroll_admin" }), false);
});

test("only the separate reviewer can lock an approved payroll run", () => {
  const approved = { status: "approved", submitted_by: userA, reviewed_by: userB };
  assert.doesNotThrow(() => ensureCanLock(approved, userB));
  assert.throws(() => ensureCanLock(approved, userA));
  assert.doesNotThrow(() => ensureCanLock(approved, userA, true));
  const selfReviewed = { status: "approved", submitted_by: userA, reviewed_by: userA };
  assert.throws(() => ensureCanLock(selfReviewed, userA));
  assert.doesNotThrow(() => ensureCanLock(selfReviewed, userA, true));
  assert.throws(() => ensureCanLock(approved, "c0000000-0000-4000-8000-000000000003"));
  assert.throws(() => ensureCanLock({ ...approved, status: "pending_review" }, userB));
});

test("Super Admin self-review is recorded as an explicit audit override",async()=>{
  const auditQueries:Array<{sql:string;params:unknown[]}>=[];
  const tenantDb={
    withTenantTransaction:(work:(client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>})=>Promise<unknown>)=>
      work({query:async(sql)=>{
        if(sql.includes("SELECT status,submitted_by"))return {rows:[{status:"pending_review",submitted_by:userA}],rowCount:1};
        if(sql.includes("UPDATE payroll_runs"))return {rows:[{
          id:"run-self-review",status:"approved",reviewed_by:userA,
          reviewed_at:"2026-12-01T10:00:00Z",decision_note:null,updated_at:"2026-12-01T10:00:00Z",
        }],rowCount:1};
        throw new Error(`Unexpected review query: ${sql}`);
      }}),
  } as unknown as TenantDbService;
  const parentDb={
    query:async(sql:string,params:unknown[]=[])=>{auditQueries.push({sql,params});return {rows:[],rowCount:1};},
  } as unknown as PlatformDatabase;
  const result=await new PayrollService(tenantDb,parentDb).review({
    ...ownerForPayroll,activeRoleCode:"super_admin",
  }, "run-self-review",{decision:"approve"},"");
  assert.equal(result.self_review_override,true);
  assert.match(String(auditQueries[0]?.params[5]),/self_review_override/);
  assert.match(String(auditQueries[0]?.params[5]),/true/);
});

test("only Super Admin can reverse a locked run, and only once", () => {
  const locked = { status:"locked", reversed_at:null };
  assert.doesNotThrow(() => ensureCanReverseLockedRun(locked,{activeRoleCode:"super_admin"}));
  assert.throws(() => ensureCanReverseLockedRun(locked,{activeRoleCode:"payroll_admin"}),ForbiddenException);
  assert.throws(() => ensureCanReverseLockedRun({...locked,status:"approved"},{activeRoleCode:"super_admin"}),ConflictException);
  assert.throws(() => ensureCanReverseLockedRun({...locked,reversed_at:"2026-12-01T00:00:00Z"},{activeRoleCode:"super_admin"}),ConflictException);
});

test("Super Admin reversal records its reason and payment confirmation in the audit trail",async()=>{
  const tenantQueries:Array<{sql:string;params:unknown[]}>=[];
  const parentQueries:Array<{sql:string;params:unknown[]}>=[];
  const tenantDb={
    withTenantTransaction:(work:(client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>})=>Promise<unknown>)=>
      work({query:async(sql,params=[])=>{
        tenantQueries.push({sql,params});
        if(sql.includes("SELECT status,reversed_at"))return {rows:[{status:"locked",reversed_at:null}],rowCount:1};
        if(sql.includes("UPDATE payroll_runs"))return {rows:[{
          id:"run-one",status:"locked",reversed_by:userA,reversed_at:"2026-12-01T00:00:00Z",
          reversal_reason:"Correcting the approved salary values",payment_not_sent_confirmed:true,
        }],rowCount:1};
        throw new Error(`Unexpected reversal query: ${sql}`);
      }}),
  } as unknown as TenantDbService;
  const parentDb={
    query:async(sql:string,params:unknown[]=[])=>{parentQueries.push({sql,params});return {rows:[],rowCount:1};},
  } as unknown as PlatformDatabase;
  const result=await new PayrollService(tenantDb,parentDb).reverseLockedRun(
    {...ownerForPayroll,activeRoleCode:"super_admin"},
    "run-one",
    {reason:"Correcting the approved salary values",payment_not_sent_confirmed:true},
    "",
  );
  assert.equal(result.status,"reversed");
  assert.equal(result.reversal_reason,"Correcting the approved salary values");
  assert.equal(tenantQueries[1]?.params[4],true);
  assert.equal(parentQueries[0]?.params[2],"hrms.payroll.run.reversed");
  assert.match(String(parentQueries[0]?.params[5]),/Correcting the approved salary values/);
});

test("locked payroll CSV escapes spreadsheet formulas and totals fixed-point values",()=>{
  const csv=buildPayrollStatementCsv("2026-11-01","2026-11-30",[
    {employee_code:"=cmd",full_name:'A "quoted" employee',department_name:"+Ops",
      gross_amount:"1200.50",deductions_amount:"100.25",net_amount:"1100.25",currency:"INR"},
  ]);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes("\"'=cmd\""));
  assert.ok(csv.includes("\"A \"\"quoted\"\" employee\""));
  assert.ok(csv.includes("\"'+Ops\""));
  assert.ok(csv.includes("\"1200.50\",\"100.25\",\"1100.25\""));
  assert.ok(csv.includes("\"TOTAL\",\"All employees\",\"\",\"INR\",\"1200.50\",\"100.25\",\"1100.25\""));
});

test("payroll statements are unavailable until a run is locked",async()=>{
  let readEntries=false;
  const tenantDb={
    withTenantTransaction:(work:(client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>})=>Promise<unknown>)=>
      work({query:async(sql)=>{if(sql.includes("FROM payroll_runs"))return {rows:[{period_start:"2026-11-01",period_end:"2026-11-30",status:"approved"}],rowCount:1};readEntries=true;return {rows:[]};}}),
  } as unknown as TenantDbService;
  const parentDb={query:async()=>({rows:[],rowCount:1})} as unknown as PlatformDatabase;
  const service=new PayrollService(tenantDb,parentDb);
  await assert.rejects(()=>service.exportLockedStatement(ownerForPayroll,"run-id",""),ConflictException);
  assert.equal(readEntries,false);
});

test("locked payroll statement decrypts tenant records and omits private notes",async()=>{
  const original=process.env.HRMS_DATA_ENCRYPTION_KEY;
  process.env.HRMS_DATA_ENCRYPTION_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const privateNote="confidential reviewer note";
  const encrypted=encryptPayDetails(tenant,entryId,{
    gross_amount:"1200.50",deductions_amount:"100.25",net_amount:"1100.25",
    currency:"INR",note:privateNote,
  });
  const tenantQueries:Array<{sql:string;params:unknown[]}>=[];
  const parentQueries:Array<{sql:string;params:unknown[]}>=[];
  const tenantDb={
    withTenantTransaction:(work:(client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>})=>Promise<unknown>)=>
      work({query:async(sql,params=[])=>{
        tenantQueries.push({sql,params});
        if(sql.includes("FROM payroll_runs"))return {rows:[{period_start:"2026-11-01",period_end:"2026-11-30",status:"locked"}],rowCount:1};
        return {rows:[{
          id:entryId,employee_code:"=E-101",full_name:"Jordan Lee",department_name:"People",
          ...encrypted,
        }],rowCount:1};
      }}),
  } as unknown as TenantDbService;
  const parentDb={
    query:async(sql:string,params:unknown[]=[])=>{parentQueries.push({sql,params});return {rows:[],rowCount:1};},
  } as unknown as PlatformDatabase;
  try{
    const result=await new PayrollService(tenantDb,parentDb)
      .exportLockedStatement(ownerForPayroll,"run-id","");
    assert.equal(result.employee_count,1);
    assert.ok(result.csv.includes("\"'=E-101\""));
    assert.ok(result.csv.includes("\"1200.50\",\"100.25\",\"1100.25\""));
    assert.equal(result.csv.includes(privateNote),false);
    assert.equal(tenantQueries[0].params[0],tenant);
    assert.equal(tenantQueries[1].params[0],tenant);
    assert.equal(tenantQueries[1].params[1],"run-id");
    assert.equal(parentQueries[0].params[2],"hrms.payroll.run.statement_exported");
  }finally{
    if(original===undefined)delete process.env.HRMS_DATA_ENCRYPTION_KEY;
    else process.env.HRMS_DATA_ENCRYPTION_KEY=original;
  }
});

test("employee payroll statements are linked by login email and only include locked runs",async()=>{
  const original=process.env.HRMS_DATA_ENCRYPTION_KEY;
  process.env.HRMS_DATA_ENCRYPTION_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const encrypted=encryptPayDetails(tenant,entryId,{
    gross_amount:"2200.00",deductions_amount:"200.00",net_amount:"2000.00",
    currency:"INR",note:"Private note must not be returned",
    scheduled_working_days:"22.00",payable_working_days:"20.00",lop_working_days:"2.00",
    earnings_lines:[{name:"Basic",amount:"2200.00"}],
    deduction_lines:[{name:"Employee PF",amount:"200.00"}],
  });
  const employee={id:"employee-login",tenantId:tenant,role:"employee",email:"PERSON@example.test",fullName:"Jordan Lee"};
  const queries:Array<{sql:string;params:unknown[]}>=[];
  let showPayslips=true;
  const tenantDb={
    withTenantTransaction:(work:(client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>})=>Promise<unknown>)=>
      work({query:async(sql,params=[])=>{
        // The portal choices of company setup are read first.
        if(sql.includes("to_regclass('public.core_company_setup_settings')"))return {rows:[{ready:true}],rowCount:1};
        if(sql.includes("step_key='portal'"))return {rows:[{data:{show_payslips:showPayslips}}],rowCount:1};
        queries.push({sql,params});
        if(sql.includes("FROM core_employees"))return {rows:[{
          id:"employee-row",employee_code:"E-7",full_name:"Jordan Lee",
          department_name:"Operations",designation_name:"Analyst",company_name:"Example Ltd",
        }],rowCount:1};
        return {rows:[{
          run_id:"run-one",entry_id:entryId,period_start:"2026-10-01",period_end:"2026-10-31",
          locked_at:"2026-11-01T08:00:00Z",...encrypted,
        }],rowCount:1};
      }}),
  } as unknown as TenantDbService;
  const service=new PayrollService(tenantDb,{query:async()=>({rows:[],rowCount:1})} as unknown as PlatformDatabase);
  try{
    const statements=await service.myStatements(employee,"");
    assert.equal(statements.employee.employee_code,"E-7");
    assert.equal(statements.employee.department_name,"Operations");
    assert.equal(statements.employee.designation_name,"Analyst");
    assert.equal(statements.company_name,"Example Ltd");
    assert.equal(statements.items.length,1);
    assert.equal(statements.items[0].net_amount,"2000.00");
    assert.equal(statements.items[0].scheduled_working_days,"22.00");
    assert.deepEqual(statements.items[0].earnings_lines,[{name:"Basic",amount:"2200.00"}]);
    assert.deepEqual(statements.items[0].deduction_lines,[{name:"Employee PF",amount:"200.00"}]);
    assert.equal(statements.items[0].breakdown_available,true);
    assert.equal("note" in statements.items[0],false);
    assert.match(queries[0].sql,/lower\(e\.work_email\)=lower\(\$2\)/);
    assert.equal(queries[0].params[0],tenant);
    assert.equal(queries[0].params[1],"PERSON@example.test");
    assert.match(queries[1].sql,/r\.status='locked'/);
    assert.equal(queries[1].params[1],"employee-row");
    await assert.rejects(()=>service.myStatements({...employee,role:"hr_admin"},""),ForbiddenException);
    assert.equal(queries.length,2);
    const periods=await service.myStatementPeriods(employee,"");
    assert.deepEqual(periods.items,[{
      run_id:"run-one",period_start:"2026-10-01",period_end:"2026-10-31",
      locked_at:"2026-11-01T08:00:00Z",
    }]);
    assert.equal("net_amount" in periods.items[0],false);
    const payslip=await service.myPayslipPdf(employee,"run-one","");
    assert.equal(payslip.period_start,"2026-10-01");
    assert.equal(payslip.bytes.subarray(0,4).toString(),"%PDF");
    await assert.rejects(
      ()=>service.myPayslipPdf(employee,"00000000-0000-4000-8000-000000000099",""),
      NotFoundException,
    );
    showPayslips=false;
    assert.deepEqual(await service.myStatementPeriods(employee,""),{items:[],hidden:true});
    await assert.rejects(()=>service.myPayslipPdf(employee,"run-one",""),ForbiddenException);
    await assert.rejects(()=>service.myStatements(employee,""),ForbiddenException);
  }finally{
    if(original===undefined)delete process.env.HRMS_DATA_ENCRYPTION_KEY;
    else process.env.HRMS_DATA_ENCRYPTION_KEY=original;
  }
});

test("salary details are limited to locked periods and owner/admin access",async()=>{
  const original=process.env.HRMS_DATA_ENCRYPTION_KEY;
  process.env.HRMS_DATA_ENCRYPTION_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const encrypted=encryptPayDetails(tenant,entryId,{
    gross_amount:"4200.00",deductions_amount:"400.00",net_amount:"3800.00",
    currency:"INR",note:"This private reviewer note must not be exposed",
  });
  const tenantQueries:Array<{sql:string;params:unknown[]}>=[];
  const auditQueries:Array<{sql:string;params:unknown[]}>=[];
  const tenantDb={
    withTenantTransaction:(work:(client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>})=>Promise<unknown>)=>
      work({query:async(sql,params=[])=>{
        tenantQueries.push({sql,params});
        if(sql.includes("FROM payroll_runs"))return {rows:[{
          id:"run-locked",period_start:"2026-11-01",period_end:"2026-11-30",locked_at:"2026-12-01T08:00:00Z",
        }],rowCount:1};
        return {rows:[{
          id:entryId,run_id:"run-locked",employee_id:userB,employee_code:"E-7",
          full_name:"Jordan Lee",department_name:"People",...encrypted,
        }],rowCount:1};
      }}),
  } as unknown as TenantDbService;
  const parentDb={
    query:async(sql:string,params:unknown[]=[])=>{auditQueries.push({sql,params});return {rows:[],rowCount:1};},
  } as unknown as PlatformDatabase;
  try{
    const result=await new PayrollService(tenantDb,parentDb).salaryDetails(ownerForPayroll,"");
    assert.equal(result.items.length,1);
    assert.equal(result.items[0].employee_count,1);
    assert.equal(result.items[0].entries[0].net_amount,"3800.00");
    assert.equal("note" in result.items[0].entries[0],false);
    assert.match(tenantQueries[0].sql,/status='locked'/);
    assert.equal(tenantQueries[0].params[0],tenant);
    assert.equal(auditQueries[0].params[2],"hrms.payroll.salary_details.viewed");
    await assert.rejects(()=>new PayrollService(tenantDb,parentDb)
      .salaryDetails({...ownerForPayroll,role:"hr_admin"},""),ForbiddenException);
    await assert.rejects(()=>new PayrollService(tenantDb,parentDb)
      .salaryDetails({...ownerForPayroll,role:"manager"},""),ForbiddenException);
    assert.equal(tenantQueries.length,2);
  }finally{
    if(original===undefined)delete process.env.HRMS_DATA_ENCRYPTION_KEY;
    else process.env.HRMS_DATA_ENCRYPTION_KEY=original;
  }
});

const ownerForPayroll={id:userA,email:"owner@example.com",role:"owner",fullName:"Owner",tenantId:tenant};

function payrollBatchDb(insertCapture?:Array<{sql:string;params:unknown[]}>,employeeHireDate="2026-01-01"){
  const employeeId="a1000000-0000-4000-8000-000000000001";
  const structureId="a2000000-0000-4000-8000-000000000002";
  const runId="a3000000-0000-4000-8000-000000000003";
  const adjustmentId="a4000000-0000-4000-8000-000000000004";
  const ctc=encryptEmployeeAnnualCtc(tenant,employeeId,"600000.00");
  const adjustment=encryptEmployeePayrollAdjustment(tenant,employeeId,adjustmentId,{
    amount:"500.00",description:"Advance repayment",
  });
  const employeeRows=[
    {component_code:"basic",component_name:"Basic",component_type:"earning",
      calculation_method:"fixed_monthly",fixed_monthly_amount:"30000"},
    {component_code:"hra",component_name:"HRA",component_type:"earning",
      calculation_method:"fixed_monthly",fixed_monthly_amount:"12000"},
    {component_code:"employer_pf",component_name:"Employer PF",component_type:"employer_contribution",
      calculation_method:"fixed_monthly",fixed_monthly_amount:"6000"},
    {component_code:"employee_pf",component_name:"Employee PF",component_type:"deduction",
      calculation_method:"fixed_monthly",fixed_monthly_amount:"1800"},
  ].map(line=>({
    id:employeeId,employee_code:"EMP-001",full_name:"Jordan Lee",employee_status:"active",
    hire_date:employeeHireDate,company_id:"a5000000-0000-4000-8000-000000000005",
    salary_structure_id:structureId,department_name:"Operations",active_structure_id:structureId,
    structure_code:"g1",structure_name:"G1 Salary",currency_code:"INR",
    ctc_ciphertext:ctc.ciphertext,ctc_nonce:ctc.nonce,ctc_tag:ctc.tag,ctc_key_id:ctc.key_id,
    already_processed:false,percent_of_ctc:null,formula:null,...line,
  }));
  const tenantDb={
    withTenantTransaction:(work:(client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>})=>Promise<unknown>)=>
      work({query:async(sql,params=[])=>{
        insertCapture?.push({sql,params});
        if(sql.includes("to_regclass('public.core_employee_pay_ctc')"))return {rows:[{
          ctc_ready:true,adjustments_ready:true,closures_ready:true,attendance_ready:true,
        }],rowCount:1};
        if(sql.includes("FROM payroll_runs"))return {rows:[{
          id:runId,period_start:new Date("2026-11-01T00:00:00.000Z"),
          period_end:new Date("2026-11-30T00:00:00.000Z"),status:"draft",
        }],rowCount:1};
        if(sql.includes("FROM core_attendance_month_closures"))return {rows:[{id:"closure-id"}],rowCount:1};
        if(sql.includes("SELECT e.id,e.employee_code"))return {rows:employeeRows,rowCount:employeeRows.length};
        if(sql.includes("FROM core_attendance_daily_results r"))return {rows:[{
          employee_id:employeeId,scheduled_working_days:"20.00",
          payable_working_days:"18.00",lop_working_days:"2.00",
        }],rowCount:1};
        if(sql.includes("FROM core_employee_payroll_adjustments"))return {rows:[{
          id:adjustmentId,employee_id:employeeId,adjustment_type:"advance_recovery",...adjustment,
        }],rowCount:1};
        if(sql.includes("INSERT INTO payroll_entries"))return {rows:[],rowCount:params.length/9};
        throw new Error(`Unexpected batch query: ${sql}`);
      }}),
  } as unknown as TenantDbService;
  const auditQueries:Array<{sql:string;params:unknown[]}>= [];
  const parentDb={
    query:async(sql:string,params:unknown[]=[])=>{auditQueries.push({sql,params});return {rows:[],rowCount:1};},
  } as unknown as PlatformDatabase;
  return {tenantDb,parentDb,employeeId,runId,auditQueries};
}

test("batch payroll previews all eligible employees with working-day pay and recorded recoveries",async()=>{
  const original=process.env.HRMS_DATA_ENCRYPTION_KEY;
  process.env.HRMS_DATA_ENCRYPTION_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  try{
    const {tenantDb,parentDb,employeeId,runId}=payrollBatchDb();
    const result=await new PayrollService(tenantDb,parentDb).payrollBatchPreview(ownerForPayroll,runId,"");
    assert.equal(result.period,"2026-11");
    assert.equal(result.basis,"working_days");
    assert.equal(result.eligible_count,1);
    assert.equal(result.items[0]?.employee_id,employeeId);
    assert.equal(result.items[0]?.scheduled_working_days,"20.00");
    assert.equal(result.items[0]?.payable_working_days,"18.00");
    assert.equal(result.items[0]?.gross_amount,"37800.00");
    assert.equal(result.items[0]?.salary_deductions_amount,"1620.00");
    assert.equal(result.items[0]?.additional_deductions_amount,"500.00");
    assert.equal(result.items[0]?.deductions_amount,"2120.00");
    assert.equal(result.items[0]?.net_amount,"35680.00");
    assert.equal(result.items[0]?.adjustments[0]?.description,"Advance repayment");
  }finally{
    if(original===undefined)delete process.env.HRMS_DATA_ENCRYPTION_KEY;
    else process.env.HRMS_DATA_ENCRYPTION_KEY=original;
  }
});

test("employees hired after the payroll period stay visible but cannot be processed",async()=>{
  const original=process.env.HRMS_DATA_ENCRYPTION_KEY;
  process.env.HRMS_DATA_ENCRYPTION_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  try{
    const {tenantDb,parentDb,employeeId,runId}=payrollBatchDb(undefined,"2026-12-01");
    const result=await new PayrollService(tenantDb,parentDb).payrollBatchPreview(ownerForPayroll,runId,"");
    assert.equal(result.items.length,1);
    assert.equal(result.items[0]?.employee_id,employeeId);
    assert.equal(result.items[0]?.can_process,false);
    assert.equal(result.items[0]?.reason,"Employee’s hire date is after this payroll period.");
  }finally{
    if(original===undefined)delete process.env.HRMS_DATA_ENCRYPTION_KEY;
    else process.env.HRMS_DATA_ENCRYPTION_KEY=original;
  }
});

test("batch payroll writes encrypted entries only for selected eligible employees",async()=>{
  const original=process.env.HRMS_DATA_ENCRYPTION_KEY;
  process.env.HRMS_DATA_ENCRYPTION_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const writes:Array<{sql:string;params:unknown[]}>= [];
  try{
    const {tenantDb,parentDb,employeeId,runId}=payrollBatchDb(writes);
    const result=await new PayrollService(tenantDb,parentDb).processPayrollBatch(
      ownerForPayroll,runId,{employee_ids:[employeeId]},"",
    );
    assert.equal(result.processed_count,1);
    const insert=writes.find(entry=>entry.sql.includes("INSERT INTO payroll_entries"));
    assert.ok(insert);
    const id=String(insert.params[1]);
    const details=decryptPayDetails(tenant,id,{
      ciphertext:insert.params[4] as Buffer,nonce:insert.params[5] as Buffer,
      tag:insert.params[6] as Buffer,key_id:String(insert.params[7]),
    });
    assert.equal(details.gross_amount,"37800.00");
    assert.equal(details.deductions_amount,"2120.00");
    assert.equal(details.net_amount,"35680.00");
    assert.equal(details.scheduled_working_days,"20.00");
    assert.equal(details.payable_working_days,"18.00");
    assert.equal(details.lop_working_days,"2.00");
    assert.deepEqual(details.earnings_lines,[
      {name:"Basic",amount:"27000.00"},
      {name:"HRA",amount:"10800.00"},
    ]);
    assert.deepEqual(details.deduction_lines,[
      {name:"Employee PF",amount:"1620.00"},
      {name:"Advance recovery: Advance repayment",amount:"500.00"},
    ]);
    assert.equal(details.note?.includes("Advance repayment"),false);
  }finally{
    if(original===undefined)delete process.env.HRMS_DATA_ENCRYPTION_KEY;
    else process.env.HRMS_DATA_ENCRYPTION_KEY=original;
  }
});

test("payroll adjustment records are encrypted and restricted to editable runs",async()=>{
  const original=process.env.HRMS_DATA_ENCRYPTION_KEY;
  process.env.HRMS_DATA_ENCRYPTION_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const employeeId="a6000000-0000-4000-8000-000000000006";
  const runId="a7000000-0000-4000-8000-000000000007";
  let inserted:unknown[]|undefined;
  try{
    const tenantDb={
      withTenantTransaction:(work:(client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>})=>Promise<unknown>)=>
        work({query:async(sql,params=[])=>{
          if(sql.includes("SELECT status FROM payroll_runs"))return {rows:[{status:"draft"}],rowCount:1};
          if(sql.includes("SELECT status FROM core_employees"))return {rows:[{status:"active"}],rowCount:1};
          if(sql.includes("SELECT 1 FROM payroll_entries"))return {rows:[],rowCount:0};
          if(sql.includes("INSERT INTO core_employee_payroll_adjustments")){inserted=params;return {rows:[],rowCount:1};}
          throw new Error(`Unexpected adjustment query: ${sql}`);
        }}),
    } as unknown as TenantDbService;
    const service=new PayrollService(tenantDb,{query:async()=>({rows:[],rowCount:1})} as unknown as PlatformDatabase);
    const result=await service.addPayrollAdjustment(ownerForPayroll,runId,{
      employee_id:employeeId,adjustment_type:"advance_recovery",amount:"2500.00",description:"November advance",
    },"");
    assert.equal(result.amount,"2500.00");
    assert.ok(inserted);
    const adjustmentId=String(inserted[1]);
    const ciphertext=inserted[5] as Buffer;
    assert.equal(ciphertext.toString("utf8").includes("2500"),false);
    assert.deepEqual(decryptEmployeePayrollAdjustment(tenant,employeeId,adjustmentId,{
      ciphertext,nonce:inserted[6] as Buffer,tag:inserted[7] as Buffer,key_id:String(inserted[8]),
    }),{amount:"2500.00",description:"November advance"});
  }finally{
    if(original===undefined)delete process.env.HRMS_DATA_ENCRYPTION_KEY;
    else process.env.HRMS_DATA_ENCRYPTION_KEY=original;
  }
});
