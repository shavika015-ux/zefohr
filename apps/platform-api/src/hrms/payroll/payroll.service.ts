import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import PDFDocument from "pdfkit";
import type { PoolClient } from "pg";
import { PlatformDatabase } from "../../database/platform-database.js";
import { TenantDbService } from "../../database/tenant-db.service.js";
import type { CoreUser } from "../core/core.service.js";
import type {
  PayrollEntryInput,
  PayrollBatchProcessInput,
  EmployeePayrollAdjustmentInput,
  PayrollReviewInput,
  PayrollRunReversalInput,
  PayrollRunCreate,
  PayrollRunListQuery,
} from "./payroll.schema.js";
import { hasOwnRecordPermission, hasAnyExplicitPermission, hasExplicitPermission } from "../../security/user-permissions.js";
import { moneyToPaise, paiseToMoney } from "./payroll.schema.js";
import {
  decryptPayDetails,
  decryptEmployeeAnnualCtc,
  decryptEmployeePayrollAdjustment,
  encryptPayDetails,
  encryptEmployeePayrollAdjustment,
  type EncryptedPayDetails,
  type PayDetails,
} from "./payroll-crypto.js";
import { buildPayrollStatementCsv } from "./payroll-export.js";
import { createEmployeeNotification } from "../notifications/notification-events.js";
import { loadPortalRules } from "./portal-rules.js";
import {
  calculateEmployeePayrollAmounts,calculateProratedPayrollAmounts,type SalaryCalculationLine,
} from "./salary-structure-calculator.js";

const managers = new Set(["owner", "admin", "hr_admin", "payroll_admin"]);

export function isPayrollSuperAdmin(user: Pick<CoreUser, "activeRoleCode" | "role">) {
  // AuthGuard maps the owner-only Super Admin role to the legacy "owner" app role.
  return user.activeRoleCode === "super_admin" || user.role === "owner";
}

export function toIsoDate(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

type SalaryDetailsEntry = {
  employee_id: string;
  employee_code: string;
  full_name: string;
  department_name: string | null;
  gross_amount: string;
  deductions_amount: string;
  net_amount: string;
  currency: string;
};
type SalaryDetailsRun = {
  run_id: string;
  period_start: string;
  period_end: string;
  locked_at: string | null;
  entries: SalaryDetailsEntry[];
  employee_count?: number;
};
type PayrollAdjustmentRecord={
  id:string;
  employee_id:string;
  adjustment_type:"advance_recovery"|"deduction";
  amount:string;
  description:string;
};
type PayrollBatchItem={
  employee_id:string;
  employee_code:string;
  full_name:string;
  department_name:string|null;
  employee_status:"active"|"on_leave";
  salary_structure:{code:string;name:string}|null;
  eligible:boolean;
  can_process:boolean;
  already_processed:boolean;
  reason:string|null;
  annual_ctc:string|null;
  monthly_ctc:string|null;
  scheduled_working_days:string;
  payable_working_days:string;
  lop_working_days:string;
  gross_amount:string|null;
  salary_deductions_amount:string|null;
  additional_deductions_amount:string|null;
  deductions_amount:string|null;
  net_amount:string|null;
  adjustments:PayrollAdjustmentRecord[];
  lines:Array<{
    component_code:string;
    component_name:string;
    component_type:"earning"|"deduction"|"employer_contribution"|"reimbursement";
    monthly_amount:string;
    payroll_amount:string;
  }>;
};

export function ensureDifferentApprover(
  creatorId: string,
  approverId: string,
  allowSuperAdminOverride = false,
) {
  if (creatorId === approverId && !allowSuperAdminOverride) {
    throw new ForbiddenException("A different workspace administrator must review this payroll run unless the active role is Super Admin.");
  }
}

export function ensureCanLock(
  run: { status: string; submitted_by: string | null; reviewed_by: string | null },
  userId: string,
  allowSuperAdminOverride = false,
) {
  if (run.status !== "approved" || !run.reviewed_by) {
    throw new ConflictException("Only an approved payroll run can be locked.");
  }
  if (!run.submitted_by) {
    throw new ConflictException("The payroll run is missing its submission record.");
  }
  if (!allowSuperAdminOverride &&
    (run.submitted_by === userId || run.reviewed_by !== userId)) {
    throw new ForbiddenException("The payroll reviewer must lock the run; its submitter cannot lock it.");
  }
}

export function ensureCanReverseLockedRun(
  run: { status: string; reversed_at?: string | null },
  user: { activeRoleCode?: string | null },
) {
  if (user.activeRoleCode !== "super_admin") {
    throw new ForbiddenException("Only the workspace Super Admin can reverse a locked payroll run.");
  }
  if (run.status !== "locked" || run.reversed_at) {
    throw new ConflictException("Only a payroll run that is currently locked can be reversed.");
  }
}

@Injectable()
export class PayrollService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(PlatformDatabase) private readonly parentDb: PlatformDatabase,
  ) {}

  runs(user: CoreUser, query: PayrollRunListQuery) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const result = await client.query(
        `SELECT r.id,r.period_start,r.period_end,
                CASE WHEN r.reversed_at IS NOT NULL THEN 'reversed' ELSE r.status END AS status,
                r.created_by,r.submitted_by,r.submitted_at,
                r.reviewed_by,r.reviewed_at,r.decision_note,r.locked_by,r.locked_at,
                r.reversed_by,r.reversed_at,r.reversal_reason,r.payment_not_sent_confirmed,
                r.created_at,r.updated_at,count(e.id)::integer AS employee_count
         FROM payroll_runs r
         LEFT JOIN payroll_entries e ON e.tenant_id=r.tenant_id AND e.run_id=r.id
         WHERE r.tenant_id=$1 AND ($2::text IS NULL OR
           (CASE WHEN r.reversed_at IS NOT NULL THEN 'reversed' ELSE r.status END)=$2)
         GROUP BY r.tenant_id,r.id
         ORDER BY r.period_start DESC,r.id DESC LIMIT $3`,
        [tenantId, query.status ?? null, query.limit],
      );
      return { items: result.rows };
    });
  }

  async salaryDetails(user: CoreUser, ip: string): Promise<{ items: SalaryDetailsRun[] }> {
    this.requireSensitivePayrollAccess(user);
    const tenantId = this.requireTenant(user);
    const result = await this.tenantDb.withTenantTransaction(async (client) => {
      const runs = await client.query(
        `SELECT id,period_start,period_end,locked_at
         FROM payroll_runs
         WHERE tenant_id=$1 AND status='locked' AND reversed_at IS NULL
         ORDER BY period_start DESC,id DESC LIMIT 100`,
        [tenantId],
      );
      const runIds = runs.rows.map((run) => run.id as string);
      if (!runIds.length) return { items: [] as SalaryDetailsRun[] };
      const records = await client.query<
        EncryptedPayDetails & {
          id: string;
          run_id: string;
          employee_id: string;
          full_name: string;
          employee_code: string;
          department_name: string | null;
        }
      >(
        `SELECT p.id,p.run_id,p.employee_id,
                p.encrypted_compensation AS ciphertext,p.encryption_nonce AS nonce,
                p.encryption_tag AS tag,p.key_id,
                e.full_name,e.employee_code,d.name AS department_name
         FROM payroll_entries p
         JOIN core_employees e ON e.tenant_id=p.tenant_id AND e.id=p.employee_id
         LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
         WHERE p.tenant_id=$1 AND p.run_id=ANY($2::uuid[])
         ORDER BY p.run_id,e.full_name,e.employee_code,p.id LIMIT 5001`,
        [tenantId,runIds],
      );
      if (records.rows.length > 5000) {
        throw new ConflictException("Salary details exceed the 5,000-row view limit. Filter to one payroll period.");
      }
      const grouped = new Map<string, SalaryDetailsRun>();
      for (const run of runs.rows) {
        grouped.set(run.id as string, {
          run_id: run.id,
          period_start: toIsoDate(run.period_start),
          period_end: toIsoDate(run.period_end),
          locked_at: run.locked_at ? String(run.locked_at) : null,
          entries: [],
        });
      }
      for (const row of records.rows) {
        const details = decryptPayDetails(tenantId,row.id,row);
        grouped.get(row.run_id)?.entries.push({
          employee_id: row.employee_id,
          employee_code: row.employee_code,
          full_name: row.full_name,
          department_name: row.department_name,
          gross_amount: details.gross_amount,
          deductions_amount: details.deductions_amount,
          net_amount: details.net_amount,
          currency: details.currency,
        });
      }
      const items = [...grouped.values()].map((run) => ({
        ...run,
        employee_count: run.entries.length,
      }));
      return { items };
    });
    await this.audit(user,tenantId,"hrms.payroll.salary_details.viewed","salary_details",tenantId,
      {period_count:result.items.length,employee_row_count:result.items.reduce((total,item)=>total+Number(item.employee_count??0),0)},ip);
    return result;
  }

  async createRun(user: CoreUser, input: PayrollRunCreate, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const [year, month] = input.period.split("-").map(Number);
    const periodStart = `${input.period}-01`;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const periodEnd = `${input.period}-${String(lastDay).padStart(2, "0")}`;
    const run = await this.tenantDb.withTenantTransaction(async (client) => {
      const result = await client.query(
        `INSERT INTO payroll_runs(tenant_id,period_start,period_end,created_by)
         VALUES($1,$2,$3,$4)
         RETURNING id,period_start,period_end,status,created_by,submitted_by,created_at,updated_at`,
        [tenantId, periodStart, periodEnd, user.id],
      );
      return result.rows[0];
    });
    await this.audit(user, tenantId, "hrms.payroll.run.created", "payroll_run", run.id,
      { period: input.period }, ip);
    return { ...run, employee_count: 0 };
  }

  async run(user: CoreUser, id: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const found = await client.query(
        `SELECT id,period_start,period_end,
                CASE WHEN reversed_at IS NOT NULL THEN 'reversed' ELSE status END AS status,
                created_by,submitted_by,submitted_at,reviewed_by,reviewed_at,decision_note,
                locked_by,locked_at,reversed_by,reversed_at,reversal_reason,
                payment_not_sent_confirmed,created_at,updated_at
         FROM payroll_runs WHERE tenant_id=$1 AND id=$2`,
        [tenantId, id],
      );
      if (!found.rowCount) throw new NotFoundException("Payroll run not found.");
      const rows = await client.query<
        EncryptedPayDetails & {
          id: string;
          employee_id: string;
          full_name: string;
          employee_code: string;
          department_name: string | null;
        }
      >(
        `SELECT p.id,p.employee_id,p.encrypted_compensation AS ciphertext,
                p.encryption_nonce AS nonce,p.encryption_tag AS tag,p.key_id,
                e.full_name,e.employee_code,d.name AS department_name
         FROM payroll_entries p
         JOIN core_employees e ON e.tenant_id=p.tenant_id AND e.id=p.employee_id
         LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
         WHERE p.tenant_id=$1 AND p.run_id=$2
         ORDER BY e.full_name,e.employee_code`,
        [tenantId, id],
      );
      const entries = rows.rows.map((row) => ({
        id: row.id,
        employee_id: row.employee_id,
        full_name: row.full_name,
        employee_code: row.employee_code,
        department_name: row.department_name,
        ...decryptPayDetails(tenantId, row.id, row),
      }));
      return { ...found.rows[0], entries };
    });
  }

  async previewEntry(user:CoreUser,runId:string,employeeId:string,ip:string){
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const preview=await this.tenantDb.withTenantTransaction(async(client)=>{
      const runResult=await client.query(
        `SELECT id,period_start,period_end,status
         FROM payroll_runs WHERE tenant_id=$1 AND id=$2`,
        [tenantId,runId],
      );
      const run=runResult.rows[0];
      if(!run)throw new NotFoundException("Payroll run not found.");
      this.requireEditable(String(run.status));
      const employeeResult=await client.query(
        `SELECT id,company_id,salary_structure_id,status
         FROM core_employees WHERE tenant_id=$1 AND id=$2`,
        [tenantId,employeeId],
      );
      const employee=employeeResult.rows[0];
      if(!employee||employee.status==="terminated")throw new NotFoundException("Active employee not found.");
      if(!employee.salary_structure_id||!employee.company_id){
        throw new ConflictException("Assign an active salary structure to this employee first.");
      }
      const ctcStorage=await client.query(
        "SELECT to_regclass('public.core_employee_pay_ctc') IS NOT NULL AS ready",
      );
      if(!ctcStorage.rows[0]?.ready){
        throw new ConflictException("Employee CTC storage needs tenant migration 034 applied.");
      }
      const ctcResult=await client.query<EncryptedPayDetails>(
        `SELECT ciphertext,nonce,authentication_tag AS tag,key_id
         FROM core_employee_pay_ctc WHERE tenant_id=$1 AND employee_id=$2`,
        [tenantId,employeeId],
      );
      const ctcRow=ctcResult.rows[0];
      if(!ctcRow){
        throw new ConflictException("Enter this employee’s annual CTC in their Pay Structure before payroll auto-fill.");
      }
      const annualCtc=decryptEmployeeAnnualCtc(tenantId,employeeId,ctcRow);
      const start=toIsoDate(run.period_start);
      const end=toIsoDate(run.period_end);
      const structureResult=await client.query(
        `SELECT s.id,s.code,s.name,s.currency_code,
                pc.code AS component_code,COALESCE(pc.name_on_payslip,pc.name) AS component_name,
                pc.component_type,pc.rounding_rule,pc.prorate_by_paid_days,
                l.calculation_method,l.fixed_monthly_amount,l.percent_of_ctc,l.formula
         FROM core_salary_structures s
         JOIN core_salary_structure_lines l
           ON l.tenant_id=s.tenant_id AND l.company_id=s.company_id AND l.salary_structure_id=s.id
         JOIN core_pay_components pc ON pc.tenant_id=l.tenant_id AND pc.id=l.pay_component_id
         WHERE s.tenant_id=$1 AND s.company_id=$2 AND s.id=$3 AND s.status='active'
           AND (s.effective_from IS NULL OR s.effective_from<=$4::date)
           AND (s.effective_to IS NULL OR s.effective_to>=$5::date)
         ORDER BY l.display_order,l.id`,
        [tenantId,employee.company_id,employee.salary_structure_id,start,end],
      );
      if(!structureResult.rows.length){
        throw new ConflictException("The assigned salary structure must be active for the full payroll month and contain components.");
      }
      const firstLine=structureResult.rows[0]!;
      if(firstLine.currency_code!=="INR"){
        throw new ConflictException("Payroll auto-fill currently supports INR salary structures only.");
      }
      const lines:SalaryCalculationLine[]=structureResult.rows.map((row)=>({
        component_code:String(row.component_code),
        component_name:String(row.component_name),
        component_type:row.component_type as SalaryCalculationLine["component_type"],
        calculation_method:row.calculation_method as SalaryCalculationLine["calculation_method"],
        rounding_rule:row.rounding_rule as SalaryCalculationLine["rounding_rule"],
        prorate_by_paid_days:row.prorate_by_paid_days as boolean|null,
        fixed_monthly_amount:row.fixed_monthly_amount===null?null:String(row.fixed_monthly_amount),
        percent_of_ctc:row.percent_of_ctc===null?null:String(row.percent_of_ctc),
        formula:row.formula===null?null:String(row.formula),
      }));
      let amounts:ReturnType<typeof calculateEmployeePayrollAmounts>;
      try{
        amounts=calculateEmployeePayrollAmounts(Number(annualCtc),lines);
      }catch(error){
        throw new ConflictException(error instanceof Error?error.message:"The salary structure cannot be calculated.");
      }
      return {
        ...amounts,
        currency:"INR" as const,
        salary_structure:{id:String(firstLine.id),code:String(firstLine.code),name:String(firstLine.name)},
      };
    });
    await this.audit(user,tenantId,"hrms.payroll.entry.salary_structure_previewed","payroll_run",runId,
      {employee_id:employeeId},ip);
    return preview;
  }

  async payrollBatchPreview(user:CoreUser,runId:string,ip:string){
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const result=await this.tenantDb.withTenantTransaction((client)=>
      this.buildPayrollBatchPreview(client,tenantId,runId));
    await this.audit(user,tenantId,"hrms.payroll.run.batch_previewed","payroll_run",runId,
      {employee_count:result.items.length,eligible_count:result.items.filter(item=>item.can_process).length},ip);
    return result;
  }

  async processPayrollBatch(
    user:CoreUser,
    runId:string,
    input:PayrollBatchProcessInput,
    ip:string,
  ){
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const result=await this.tenantDb.withTenantTransaction(async(client)=>{
      const preview=await this.buildPayrollBatchPreview(client,tenantId,runId,true);
      const selected=new Set(input.employee_ids);
      const selectedItems=preview.items.filter(item=>selected.has(item.employee_id));
      if(selectedItems.length!==selected.size||selectedItems.some(item=>!item.can_process)){
        throw new ConflictException("One or more selected employees are no longer eligible for this payroll run.");
      }
      const encryptedEntries=selectedItems.map((item)=>{
        if(!item.gross_amount||!item.deductions_amount)throw new ConflictException("A selected payroll amount is missing.");
        const earningsLines=item.lines
          .filter(line=>line.component_type==="earning")
          .map(line=>({name:line.component_name,amount:line.payroll_amount}));
        const deductionLines=[
          ...item.lines
            .filter(line=>line.component_type==="deduction")
            .map(line=>({name:line.component_name,amount:line.payroll_amount})),
          ...item.adjustments.map(adjustment=>({
            name:adjustment.adjustment_type==="advance_recovery"
              ? `Advance recovery: ${adjustment.description}`
              : adjustment.description,
            amount:adjustment.amount,
          })),
        ];
        const id=randomUUID();
        const encrypted=encryptPayDetails(tenantId,id,{
          gross_amount:item.gross_amount,
          deductions_amount:item.deductions_amount,
          net_amount:item.net_amount!,
          currency:"INR",
          note:"Calculated from employee CTC, salary structure, locked working days, and recorded adjustments.",
          scheduled_working_days:item.scheduled_working_days,
          payable_working_days:item.payable_working_days,
          lop_working_days:item.lop_working_days,
          earnings_lines:earningsLines,
          deduction_lines:deductionLines,
        });
        return {id,employee_id:item.employee_id,encrypted};
      });
      for(let offset=0;offset<encryptedEntries.length;offset+=100){
        const chunk=encryptedEntries.slice(offset,offset+100);
        const params:unknown[]=[];
        const values=chunk.map((entry,index)=>{
          const base=index*9;
          params.push(tenantId,entry.id,runId,entry.employee_id,entry.encrypted.ciphertext,
            entry.encrypted.nonce,entry.encrypted.tag,entry.encrypted.key_id,user.id);
          return `($${base+1},$${base+2},$${base+3},$${base+4},$${base+5},$${base+6},$${base+7},$${base+8},$${base+9},$${base+9})`;
        });
        await client.query(
          `INSERT INTO payroll_entries
            (tenant_id,id,run_id,employee_id,encrypted_compensation,encryption_nonce,
             encryption_tag,key_id,created_by,updated_by)
           VALUES ${values.join(",")}`,
          params,
        );
      }
      return {
        processed_count:encryptedEntries.length,
        items:selectedItems.map(item=>({
          employee_id:item.employee_id,employee_code:item.employee_code,
          full_name:item.full_name,gross_amount:item.gross_amount,
          deductions_amount:item.deductions_amount,net_amount:item.net_amount,
        })),
      };
    });
    await this.audit(user,tenantId,"hrms.payroll.run.batch_processed","payroll_run",runId,
      {processed_count:result.processed_count},ip);
    return result;
  }

  async addPayrollAdjustment(
    user:CoreUser,
    runId:string,
    input:EmployeePayrollAdjustmentInput,
    ip:string,
  ){
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const id=randomUUID();
    const amount=paiseToMoney(moneyToPaise(input.amount));
    const encrypted=encryptEmployeePayrollAdjustment(tenantId,input.employee_id,id,{
      amount,description:input.description,
    });
    const result=await this.tenantDb.withTenantTransaction(async(client)=>{
      const run=await client.query(
        "SELECT status FROM payroll_runs WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
        [tenantId,runId],
      );
      if(!run.rowCount)throw new NotFoundException("Payroll run not found.");
      this.requireEditable(String(run.rows[0]!.status));
      const employee=await client.query(
        "SELECT status FROM core_employees WHERE tenant_id=$1 AND id=$2",
        [tenantId,input.employee_id],
      );
      if(!employee.rowCount||employee.rows[0]!.status==="terminated"){
        throw new NotFoundException("Active employee not found.");
      }
      const existing=await client.query(
        "SELECT 1 FROM payroll_entries WHERE tenant_id=$1 AND run_id=$2 AND employee_id=$3",
        [tenantId,runId,input.employee_id],
      );
      if(existing.rowCount)throw new ConflictException("Remove or edit the processed payroll entry before changing its adjustments.");
      await client.query(
        `INSERT INTO core_employee_payroll_adjustments
          (tenant_id,id,run_id,employee_id,adjustment_type,ciphertext,nonce,
           authentication_tag,key_id,created_by,updated_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)`,
        [tenantId,id,runId,input.employee_id,input.adjustment_type,encrypted.ciphertext,
          encrypted.nonce,encrypted.tag,encrypted.key_id,user.id],
      );
      return {id,employee_id:input.employee_id,adjustment_type:input.adjustment_type,amount,description:input.description};
    });
    await this.audit(user,tenantId,"hrms.payroll.adjustment.created","payroll_adjustment",id,
      {run_id:runId,employee_id:input.employee_id,adjustment_type:input.adjustment_type},ip);
    return result;
  }

  async updatePayrollAdjustment(
    user:CoreUser,
    runId:string,
    adjustmentId:string,
    input:EmployeePayrollAdjustmentInput,
    ip:string,
  ){
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const result=await this.tenantDb.withTenantTransaction(async(client)=>{
      const run=await client.query(
        "SELECT status FROM payroll_runs WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
        [tenantId,runId],
      );
      if(!run.rowCount)throw new NotFoundException("Payroll run not found.");
      this.requireEditable(String(run.rows[0]!.status));
      const current=await client.query(
        `SELECT employee_id,adjustment_type,status FROM core_employee_payroll_adjustments
         WHERE tenant_id=$1 AND run_id=$2 AND id=$3 FOR UPDATE`,
        [tenantId,runId,adjustmentId],
      );
      if(!current.rowCount)throw new NotFoundException("Payroll adjustment not found.");
      const existing=current.rows[0]!;
      if(existing.status!=="active")throw new ConflictException("Only active payroll adjustments can be changed.");
      if(existing.employee_id!==input.employee_id)throw new ConflictException("An adjustment cannot be moved to another employee.");
      const processed=await client.query(
        "SELECT 1 FROM payroll_entries WHERE tenant_id=$1 AND run_id=$2 AND employee_id=$3",
        [tenantId,runId,input.employee_id],
      );
      if(processed.rowCount)throw new ConflictException("Remove or edit the processed payroll entry before changing its adjustments.");
      const amount=paiseToMoney(moneyToPaise(input.amount));
      const encrypted=encryptEmployeePayrollAdjustment(tenantId,input.employee_id,adjustmentId,{
        amount,description:input.description,
      });
      await client.query(
        `UPDATE core_employee_payroll_adjustments SET adjustment_type=$4,ciphertext=$5,nonce=$6,
          authentication_tag=$7,key_id=$8,updated_by=$9,updated_at=now()
         WHERE tenant_id=$1 AND run_id=$2 AND id=$3`,
        [tenantId,runId,adjustmentId,input.adjustment_type,encrypted.ciphertext,
          encrypted.nonce,encrypted.tag,encrypted.key_id,user.id],
      );
      return {id:adjustmentId,employee_id:input.employee_id,adjustment_type:input.adjustment_type,amount,description:input.description};
    });
    await this.audit(user,tenantId,"hrms.payroll.adjustment.updated","payroll_adjustment",adjustmentId,
      {run_id:runId,employee_id:input.employee_id,adjustment_type:input.adjustment_type},ip);
    return result;
  }

  async voidPayrollAdjustment(user:CoreUser,runId:string,adjustmentId:string,ip:string){
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const result=await this.tenantDb.withTenantTransaction(async(client)=>{
      const run=await client.query(
        "SELECT status FROM payroll_runs WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
        [tenantId,runId],
      );
      if(!run.rowCount)throw new NotFoundException("Payroll run not found.");
      this.requireEditable(String(run.rows[0]!.status));
      const adjustment=await client.query(
        `SELECT employee_id,status FROM core_employee_payroll_adjustments
         WHERE tenant_id=$1 AND run_id=$2 AND id=$3 FOR UPDATE`,
        [tenantId,runId,adjustmentId],
      );
      if(!adjustment.rowCount)throw new NotFoundException("Payroll adjustment not found.");
      if(adjustment.rows[0]!.status!=="active")throw new ConflictException("This payroll adjustment is already voided.");
      const processed=await client.query(
        "SELECT 1 FROM payroll_entries WHERE tenant_id=$1 AND run_id=$2 AND employee_id=$3",
        [tenantId,runId,adjustment.rows[0]!.employee_id],
      );
      if(processed.rowCount)throw new ConflictException("Remove or edit the processed payroll entry before changing its adjustments.");
      await client.query(
        `UPDATE core_employee_payroll_adjustments SET status='voided',updated_by=$4,updated_at=now()
         WHERE tenant_id=$1 AND run_id=$2 AND id=$3`,
        [tenantId,runId,adjustmentId,user.id],
      );
      return {id:adjustmentId,employee_id:adjustment.rows[0]!.employee_id};
    });
    await this.audit(user,tenantId,"hrms.payroll.adjustment.voided","payroll_adjustment",adjustmentId,
      {run_id:runId,employee_id:result.employee_id},ip);
    return {id:result.id,status:"voided"};
  }

  async exportLockedStatement(user:CoreUser,id:string,ip:string){
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const statement=await this.tenantDb.withTenantTransaction(async(client)=>{
      const run=await client.query(
        `SELECT period_start,period_end,status FROM payroll_runs
         WHERE tenant_id=$1 AND id=$2`,
        [tenantId,id],
      );
      if(!run.rowCount)throw new NotFoundException("Payroll run not found.");
      if(run.rows[0].status!=="locked"){
        throw new ConflictException("Lock the payroll run before downloading its statement.");
      }
      const result=await client.query<
        EncryptedPayDetails&{id:string;employee_code:string;full_name:string;department_name:string|null}
      >(
        `SELECT p.id,p.encrypted_compensation AS ciphertext,
                p.encryption_nonce AS nonce,p.encryption_tag AS tag,p.key_id,
                e.employee_code,e.full_name,d.name AS department_name
         FROM payroll_entries p
         JOIN core_employees e ON e.tenant_id=p.tenant_id AND e.id=p.employee_id
         LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
         WHERE p.tenant_id=$1 AND p.run_id=$2
         ORDER BY e.full_name,e.employee_code,p.id LIMIT 10001`,
        [tenantId,id],
      );
      if(result.rows.length>10000){
        throw new ConflictException("This statement exceeds 10,000 employees and cannot be downloaded.");
      }
      const entries=result.rows.map((row)=>{
        const details=decryptPayDetails(tenantId,row.id,row);
        return {
          employee_code:row.employee_code,full_name:row.full_name,
          department_name:row.department_name,gross_amount:details.gross_amount,
          deductions_amount:details.deductions_amount,net_amount:details.net_amount,
          currency:details.currency,
        };
      });
      return {
        period_start:toIsoDate(run.rows[0].period_start),
        period_end:toIsoDate(run.rows[0].period_end),
        csv:buildPayrollStatementCsv(
          toIsoDate(run.rows[0].period_start),
          toIsoDate(run.rows[0].period_end),
          entries,
        ),
        employee_count:entries.length,
      };
    });
    await this.audit(user,tenantId,"hrms.payroll.run.statement_exported","payroll_run",id,
      {employee_count:statement.employee_count},ip);
    return statement;
  }

  /** Company setup step 11 can keep payslips off the employee portal. */
  private payslipsShown(user:CoreUser){
    const tenantId=this.requireTenant(user);
    return this.tenantDb.withTenantTransaction(async(client)=>(await loadPortalRules(client,tenantId)).show_payslips);
  }

  async myStatements(user:CoreUser,ip:string){
    this.requireEmployee(user);
    if(!await this.payslipsShown(user))throw new ForbiddenException("Your company does not show payslips here. Contact payroll for a copy.");
    const tenantId=this.requireTenant(user);
    if(!user.email)throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
    const email=user.email.trim();
    const result=await this.tenantDb.withTenantTransaction(async(client)=>{
      const employees=await client.query(
        `SELECT e.id,e.employee_code,e.full_name,d.name AS department_name,
                g.name AS designation_name,
                COALESCE(NULLIF(c.legal_name,''),NULLIF(c.trade_name,'')) AS company_name
         FROM core_employees e
         LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
         LEFT JOIN core_designations g ON g.tenant_id=e.tenant_id AND g.id=e.designation_id
         LEFT JOIN core_legal_entities c ON c.tenant_id=e.tenant_id AND c.id=e.company_id
         WHERE e.tenant_id=$1 AND lower(e.work_email)=lower($2) AND e.status<>'terminated'
         ORDER BY e.id LIMIT 2`,
        [tenantId,email],
      );
      if(employees.rows.length!==1){
        throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
      }
      const employee=employees.rows[0] as {
        id:string;employee_code:string;full_name:string;
        department_name:string|null;designation_name:string|null;company_name:string|null;
      };
      const statements=await client.query<
        EncryptedPayDetails&{run_id:string;entry_id:string;period_start:string;period_end:string;locked_at:string}
      >(
        `SELECT r.id AS run_id,p.id AS entry_id,r.period_start,r.period_end,r.locked_at,
                p.encrypted_compensation AS ciphertext,p.encryption_nonce AS nonce,
                p.encryption_tag AS tag,p.key_id
         FROM payroll_runs r
         JOIN payroll_entries p ON p.tenant_id=r.tenant_id AND p.run_id=r.id
         WHERE r.tenant_id=$1 AND p.employee_id=$2 AND r.status='locked'
           AND r.reversed_at IS NULL
         ORDER BY r.period_start DESC,r.id DESC LIMIT 50`,
        [tenantId,employee.id],
      );
      return {
        employee:{
          employee_code:employee.employee_code,full_name:employee.full_name,
          department_name:employee.department_name,designation_name:employee.designation_name,
        },
        company_name:employee.company_name,
        items:statements.rows.map((row)=>{
          const details=decryptPayDetails(tenantId,row.entry_id,row);
          return {
            run_id:row.run_id,period_start:toIsoDate(row.period_start),
            period_end:toIsoDate(row.period_end),locked_at:row.locked_at,
            gross_amount:details.gross_amount,deductions_amount:details.deductions_amount,
            net_amount:details.net_amount,currency:details.currency,
            scheduled_working_days:details.scheduled_working_days??null,
            payable_working_days:details.payable_working_days??null,
            lop_working_days:details.lop_working_days??null,
            earnings_lines:details.earnings_lines??[],
            deduction_lines:details.deduction_lines??[],
            breakdown_available:Array.isArray(details.earnings_lines),
          };
        }),
      };
    });
    await this.audit(user,tenantId,"hrms.payroll.employee_statements_viewed","employee_payroll",
      user.id,{statement_count:result.items.length},ip);
    return result;
  }

  async myStatementPeriods(user:CoreUser,ip:string){
    this.requireEmployee(user);
    if(!await this.payslipsShown(user))return {items:[],hidden:true};
    const statements=await this.myStatements(user,ip);
    return {
      items:statements.items.map(({run_id,period_start,period_end,locked_at})=>({
        run_id,period_start,period_end,locked_at,
      })),
    };
  }

  async myPayslipPdf(user:CoreUser,runId:string,ip:string){
    this.requireEmployee(user);
    const statements=await this.myStatements(user,ip);
    const statement=statements.items.find((item)=>item.run_id===runId);
    if(!statement)throw new NotFoundException("Payslip not found.");
    const bytes=await this.renderEmployeePayslipPdf(
      statements.employee,statements.company_name,statement,
    );
    await this.audit(user,this.requireTenant(user),"hrms.payroll.employee_payslip_downloaded",
      "payroll_run",runId,{period_start:statement.period_start,period_end:statement.period_end},ip);
    return {period_start:statement.period_start,bytes};
  }

  private renderEmployeePayslipPdf(
    employee:{
      employee_code:string;full_name:string;
      department_name:string|null;designation_name:string|null;
    },
    companyName:string|null,
    statement:{
      period_start:string;period_end:string;gross_amount:string;deductions_amount:string;
      net_amount:string;currency:"INR";scheduled_working_days:string|null;
      payable_working_days:string|null;lop_working_days:string|null;
      earnings_lines:{name:string;amount:string}[];deduction_lines:{name:string;amount:string}[];
      breakdown_available:boolean;
    },
  ){
    return new Promise<Buffer>((resolve,reject)=>{
      const chunks:Buffer[]=[];
      const document=new PDFDocument({
        size:"A4",margin:48,
        info:{Title:`ZefoHR payslip ${statement.period_start.slice(0,7)}`,Author:"ZefoHR"},
      });
      document.on("data",(chunk:Buffer)=>chunks.push(chunk));
      document.on("end",()=>resolve(Buffer.concat(chunks)));
      document.on("error",reject);
      const money=(value:string)=>new Intl.NumberFormat("en-IN",{
        style:"currency",currency:statement.currency,minimumFractionDigits:2,maximumFractionDigits:2,
      }).format(Number(value));
      const displayDate=(value:string)=>new Intl.DateTimeFormat("en-IN",{
        day:"2-digit",month:"short",year:"numeric",timeZone:"Asia/Kolkata",
      }).format(new Date(`${value.slice(0,10)}T12:00:00Z`));
      const period=new Intl.DateTimeFormat("en-IN",{
        month:"long",year:"numeric",timeZone:"Asia/Kolkata",
      }).format(new Date(`${statement.period_start.slice(0,7)}-01T12:00:00Z`));
      const addPair=(label:string,value:string,bold=false)=>{
        let y=document.y;
        const font=bold?"Helvetica-Bold":"Helvetica";
        const fontSize=10;
        document.font(font).fontSize(fontSize);
        const labelHeight=document.heightOfString(label,{width:330});
        if(y+Math.max(labelHeight,14)+5>document.page.height-document.page.margins.bottom){
          document.addPage();
          y=document.y;
        }
        document.fillColor("#374151").text(label,48,y,{width:330});
        document.font(font).fontSize(fontSize).fillColor("#374151")
          .text(value,392,y,{width:155,align:"right"});
        document.y=y+Math.max(labelHeight,14)+5;
      };
      const addSection=(title:string,lines:{name:string;amount:string}[],total:string)=>{
        document.moveDown(0.8);
        document.font("Helvetica-Bold").fontSize(13).fillColor("#123b78").text(title,48,document.y);
        document.moveDown(0.5);
        if(!statement.breakdown_available){
          document.font("Helvetica").fontSize(9).fillColor("#6b7280")
            .text(`Detailed ${title.toLowerCase()} breakdown unavailable for this period.`,48,document.y);
          document.moveDown(0.4);
        }else if(!lines.length){
          document.font("Helvetica").fontSize(9).fillColor("#6b7280")
            .text(`No ${title.toLowerCase()} components recorded.`,48,document.y);
          document.moveDown(0.4);
        }else{
          for(const line of lines)addPair(line.name,money(line.amount));
        }
        addPair(`Total ${title.toLowerCase()}`,money(total),true);
      };

      document.font("Helvetica-Bold").fontSize(22).fillColor("#123b78").text("ZefoHR");
      document.moveDown(0.7);
      if(companyName){
        document.font("Helvetica-Bold").fontSize(12).fillColor("#111827").text(companyName);
        document.moveDown(0.4);
      }
      document.font("Helvetica-Bold").fontSize(18).fillColor("#111827").text("PAYSLIP");
      document.moveDown(0.35);
      document.font("Helvetica").fontSize(10).fillColor("#4b5563")
        .text(`Pay period: ${period} · ${displayDate(statement.period_start)} to ${displayDate(statement.period_end)}`);
      document.moveDown(0.8);
      document.font("Helvetica-Bold").fontSize(12).fillColor("#123b78").text("Employee details");
      document.moveDown(0.4);
      addPair("Employee name",employee.full_name);
      addPair("Employee code",employee.employee_code);
      if(employee.department_name)addPair("Department",employee.department_name);
      if(employee.designation_name)addPair("Designation",employee.designation_name);
      if(statement.scheduled_working_days!==null)addPair("Scheduled working days",statement.scheduled_working_days);
      if(statement.payable_working_days!==null)addPair("Payable working days",statement.payable_working_days);
      if(statement.lop_working_days!==null)addPair("LOP working days",statement.lop_working_days);
      addSection("Earnings",statement.earnings_lines,statement.gross_amount);
      addSection("Deductions",statement.deduction_lines,statement.deductions_amount);
      document.moveDown(0.8);
      if(document.y+42>document.page.height-document.page.margins.bottom)document.addPage();
      document.roundedRect(48,document.y,499,42,8).fill("#eef5f1");
      document.font("Helvetica-Bold").fontSize(12).fillColor("#123b78")
        .text("Net pay",62,document.y+14,{continued:true});
      document.text(money(statement.net_amount),{align:"right"});
      document.end();
    });
  }

  async addEntry(user: CoreUser, runId: string, input: PayrollEntryInput, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const entryId = randomUUID();
    const encrypted = this.encryptInput(tenantId, entryId, input);
    const entry = await this.tenantDb.withTenantTransaction(async (client) => {
      const run = await client.query(
        "SELECT status FROM payroll_runs WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
        [tenantId, runId],
      );
      if (!run.rowCount) throw new NotFoundException("Payroll run not found.");
      this.requireEditable(run.rows[0].status);
      const employee = await client.query(
        "SELECT status FROM core_employees WHERE tenant_id=$1 AND id=$2",
        [tenantId, input.employee_id],
      );
      if (!employee.rowCount || employee.rows[0].status === "terminated") {
        throw new NotFoundException("Active employee not found.");
      }
      const result = await client.query(
        `INSERT INTO payroll_entries
          (tenant_id,id,run_id,employee_id,encrypted_compensation,encryption_nonce,
           encryption_tag,key_id,created_by,updated_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)
         RETURNING id,employee_id,created_at,updated_at`,
        [tenantId, entryId, runId, input.employee_id, encrypted.ciphertext,
          encrypted.nonce, encrypted.tag, encrypted.key_id, user.id],
      );
      return result.rows[0];
    });
    await this.audit(user, tenantId, "hrms.payroll.entry.created", "payroll_entry", entry.id,
      { run_id: runId, fields: ["employee_id", "compensation"] }, ip);
    return { ...entry, ...this.detailsForResponse(input) };
  }

  async updateEntry(
    user: CoreUser,
    runId: string,
    entryId: string,
    input: PayrollEntryInput,
    ip: string,
  ) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const encrypted = this.encryptInput(tenantId, entryId, input);
    const entry = await this.tenantDb.withTenantTransaction(async (client) => {
      const run = await client.query(
        "SELECT status FROM payroll_runs WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
        [tenantId, runId],
      );
      if (!run.rowCount) throw new NotFoundException("Payroll run not found.");
      this.requireEditable(run.rows[0].status);
      const employee = await client.query(
        "SELECT status FROM core_employees WHERE tenant_id=$1 AND id=$2",
        [tenantId, input.employee_id],
      );
      if (!employee.rowCount || employee.rows[0].status === "terminated") {
        throw new NotFoundException("Active employee not found.");
      }
      const result = await client.query(
        `UPDATE payroll_entries SET employee_id=$4,encrypted_compensation=$5,
           encryption_nonce=$6,encryption_tag=$7,key_id=$8,updated_by=$9,updated_at=now()
         WHERE tenant_id=$1 AND run_id=$2 AND id=$3
         RETURNING id,employee_id,created_at,updated_at`,
        [tenantId, runId, entryId, input.employee_id, encrypted.ciphertext,
          encrypted.nonce, encrypted.tag, encrypted.key_id, user.id],
      );
      if (!result.rowCount) throw new NotFoundException("Payroll entry not found.");
      return result.rows[0];
    });
    await this.audit(user, tenantId, "hrms.payroll.entry.updated", "payroll_entry", entryId,
      { run_id: runId, fields: ["employee_id", "compensation"] }, ip);
    return { ...entry, ...this.detailsForResponse(input) };
  }

  async submit(user: CoreUser, id: string, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const result = await this.tenantDb.withTenantTransaction(async (client) => {
      const run = await client.query(
        "SELECT status FROM payroll_runs WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
        [tenantId, id],
      );
      if (!run.rowCount) throw new NotFoundException("Payroll run not found.");
      if (!["draft", "changes_requested"].includes(run.rows[0].status)) {
        throw new ConflictException("Only a draft payroll run can be submitted for review.");
      }
      const entries = await client.query(
        "SELECT count(*)::integer AS count FROM payroll_entries WHERE tenant_id=$1 AND run_id=$2",
        [tenantId, id],
      );
      if (!entries.rows[0].count) throw new ConflictException("Add at least one employee before submitting this run.");
      const updated = await client.query(
        `UPDATE payroll_runs SET status='pending_review',submitted_by=$3,submitted_at=now(),
           reviewed_by=NULL,reviewed_at=NULL,decision_note=NULL,updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,status,submitted_by,submitted_at,updated_at`,
        [tenantId, id, user.id],
      );
      const employees = await client.query<{employee_id:string}>(
        `SELECT employee_id FROM payroll_entries
         WHERE tenant_id=$1 AND run_id=$2`,
        [tenantId,id],
      );
      const notificationSchema=await client.query(
        "SELECT to_regclass('public.core_hrms_notifications') IS NOT NULL AS ready",
      );
      for(const entry of notificationSchema.rows[0]?.ready?employees.rows:[]) {
        await createEmployeeNotification(client,{
          tenantId,employeeId:entry.employee_id,eventKey:`payslip-available:${id}`,
          category:"payroll",title:"Your payslip is available",
          message:"A finalized payslip is now available in My Payslips.",
          href:"/my-payslips",
        },true);
      }
      return updated.rows[0];
    });
    await this.audit(user, tenantId, "hrms.payroll.run.submitted", "payroll_run", id, {}, ip);
    return result;
  }

  async review(user: CoreUser, id: string, input: PayrollReviewInput, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const result = await this.tenantDb.withTenantTransaction(async (client) => {
      const run = await client.query(
        "SELECT status,submitted_by FROM payroll_runs WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
        [tenantId, id],
      );
      if (!run.rowCount) throw new NotFoundException("Payroll run not found.");
      if (!run.rows[0].submitted_by) {
        throw new ConflictException("Submit the payroll run before requesting a review.");
      }
      const superAdmin = isPayrollSuperAdmin(user);
      const selfReviewOverride = run.rows[0].submitted_by === user.id && superAdmin;
      ensureDifferentApprover(run.rows[0].submitted_by, user.id, superAdmin);
      if (run.rows[0].status !== "pending_review") {
        throw new ConflictException("Only a payroll run awaiting review can be reviewed.");
      }
      const status = input.decision === "approve" ? "approved" : "changes_requested";
      const updated = await client.query(
        `UPDATE payroll_runs SET status=$3,reviewed_by=$4,reviewed_at=now(),
           decision_note=$5,updated_at=now()
         WHERE tenant_id=$1 AND id=$2
       RETURNING id,status,reviewed_by,reviewed_at,decision_note,updated_at`,
        [tenantId, id, status, user.id, input.note ?? null],
      );
      return { ...updated.rows[0], self_review_override: selfReviewOverride };
    });
    await this.audit(user, tenantId, `hrms.payroll.run.${result.status}`, "payroll_run", id,
      {
        status: result.status,
        has_note: Boolean(input.note),
        self_review_override: result.self_review_override,
      }, ip);
    return result;
  }

  async lock(user: CoreUser, id: string, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const result = await this.tenantDb.withTenantTransaction(async (client) => {
      const run = await client.query(
        `SELECT status,submitted_by,reviewed_by FROM payroll_runs
         WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
        [tenantId, id],
      );
      if (!run.rowCount) throw new NotFoundException("Payroll run not found.");
       const superAdmin = isPayrollSuperAdmin(user);
       const superAdminOverride = superAdmin &&
         (run.rows[0].submitted_by === user.id || run.rows[0].reviewed_by !== user.id);
       ensureCanLock(run.rows[0], user.id, superAdmin);
      const updated = await client.query(
        `UPDATE payroll_runs SET status='locked',locked_by=$3,locked_at=now(),updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,status,locked_by,locked_at,updated_at`,
        [tenantId, id, user.id],
      );
       return { ...updated.rows[0], super_admin_override: superAdminOverride };
    });
     await this.audit(user, tenantId, "hrms.payroll.run.locked", "payroll_run", id,
       { super_admin_override: result.super_admin_override }, ip);
    return result;
  }

  async reverseLockedRun(user: CoreUser, id: string, input: PayrollRunReversalInput, ip: string) {
    this.requireSuperAdmin(user);
    const tenantId = this.requireTenant(user);
    const result = await this.tenantDb.withTenantTransaction(async (client) => {
      const run = await client.query(
        `SELECT status,reversed_at FROM payroll_runs
         WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
        [tenantId, id],
      );
      if (!run.rowCount) throw new NotFoundException("Payroll run not found.");
      ensureCanReverseLockedRun(run.rows[0], user);
      const updated = await client.query(
        `UPDATE payroll_runs
         SET reversed_by=$3,reversed_at=now(),reversal_reason=$4,
             payment_not_sent_confirmed=$5,updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,status,reversed_by,reversed_at,reversal_reason,payment_not_sent_confirmed`,
        [tenantId, id, user.id, input.reason, input.payment_not_sent_confirmed],
      );
      return { ...updated.rows[0], status: "reversed" };
    });
    await this.audit(user, tenantId, "hrms.payroll.run.reversed", "payroll_run", id, {
      reason: result.reversal_reason,
      payment_not_sent_confirmed: result.payment_not_sent_confirmed,
    }, ip);
    return result;
  }

  private encryptInput(tenantId: string, entryId: string, input: PayrollEntryInput) {
    const gross = moneyToPaise(input.gross_amount);
    const deductions = moneyToPaise(input.deductions_amount);
    const details: PayDetails = {
      gross_amount: paiseToMoney(gross),
      deductions_amount: paiseToMoney(deductions),
      net_amount: paiseToMoney(gross - deductions),
      currency: "INR",
      note: input.note ?? null,
    };
    return encryptPayDetails(tenantId, entryId, details);
  }

  private detailsForResponse(input: PayrollEntryInput) {
    const gross = moneyToPaise(input.gross_amount);
    const deductions = moneyToPaise(input.deductions_amount);
    return {
      gross_amount: paiseToMoney(gross),
      deductions_amount: paiseToMoney(deductions),
      net_amount: paiseToMoney(gross - deductions),
      currency: "INR" as const,
      note: input.note ?? null,
    };
  }

  private async buildPayrollBatchPreview(
    client:PoolClient,
    tenantId:string,
    runId:string,
    lockRun=false,
  ){
    const migrationState=await client.query(
      `SELECT to_regclass('public.core_employee_pay_ctc') IS NOT NULL AS ctc_ready,
              to_regclass('public.core_employee_payroll_adjustments') IS NOT NULL AS adjustments_ready,
              to_regclass('public.core_attendance_month_closures') IS NOT NULL AS closures_ready,
              to_regclass('public.core_attendance_daily_results') IS NOT NULL AS attendance_ready`,
    );
    const ready=migrationState.rows[0];
    if(!ready?.ctc_ready)throw new ConflictException("Apply employee CTC migration 034 before preparing batch payroll.");
    if(!ready?.adjustments_ready)throw new ConflictException("Apply payroll adjustments migration 035 before preparing batch payroll.");
    if(!ready?.closures_ready||!ready?.attendance_ready){
      throw new ConflictException("Attendance month-close migration 028 is required before batch payroll.");
    }
    const run=await client.query(
      `SELECT id,period_start,period_end,status FROM payroll_runs
       WHERE tenant_id=$1 AND id=$2${lockRun?" FOR UPDATE":""}`,
      [tenantId,runId],
    );
    if(!run.rowCount)throw new NotFoundException("Payroll run not found.");
    const runRow=run.rows[0]!;
    this.requireEditable(String(runRow.status));
    const periodStart=toIsoDate(runRow.period_start);
    const periodEnd=toIsoDate(runRow.period_end);
    const closure=await client.query(
      "SELECT id FROM core_attendance_month_closures WHERE tenant_id=$1 AND month_start=$2::date",
      [tenantId,`${periodStart.slice(0,7)}-01`],
    );
    if(!closure.rowCount){
      throw new ConflictException("Lock the attendance month before preparing payroll.");
    }
    const employees=await client.query(
      `SELECT e.id,e.employee_code,e.full_name,e.status AS employee_status,e.hire_date::text,
              e.company_id,e.salary_structure_id,d.name AS department_name,
              s.id AS active_structure_id,s.code AS structure_code,s.name AS structure_name,
              s.currency_code,s.effective_from::text AS structure_effective_from,
              s.effective_to::text AS structure_effective_to,
              c.ciphertext AS ctc_ciphertext,c.nonce AS ctc_nonce,
              c.authentication_tag AS ctc_tag,c.key_id AS ctc_key_id,
              pc.code AS component_code,COALESCE(pc.name_on_payslip,pc.name) AS component_name,
              pc.component_type,pc.rounding_rule,pc.prorate_by_paid_days,
              l.calculation_method,l.fixed_monthly_amount,l.percent_of_ctc,l.formula,
              (pe.id IS NOT NULL) AS already_processed
       FROM core_employees e
       LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
       LEFT JOIN core_employee_pay_ctc c ON c.tenant_id=e.tenant_id AND c.employee_id=e.id
       LEFT JOIN core_salary_structures s
         ON s.tenant_id=e.tenant_id AND s.company_id=e.company_id AND s.id=e.salary_structure_id
        AND s.status='active'
        AND (s.effective_from IS NULL OR s.effective_from<=$3::date)
        AND (s.effective_to IS NULL OR s.effective_to>=$4::date)
       LEFT JOIN core_salary_structure_lines l
         ON l.tenant_id=s.tenant_id AND l.company_id=s.company_id AND l.salary_structure_id=s.id
       LEFT JOIN core_pay_components pc ON pc.tenant_id=l.tenant_id AND pc.id=l.pay_component_id
       LEFT JOIN payroll_entries pe
         ON pe.tenant_id=e.tenant_id AND pe.run_id=$2 AND pe.employee_id=e.id
       WHERE e.tenant_id=$1 AND e.status IN ('active','on_leave')
       ORDER BY e.full_name,e.employee_code,l.display_order,l.id`,
      [tenantId,runId,periodStart,periodEnd],
    );
    const attendance=await client.query(
      `SELECT r.employee_id,
              count(*) FILTER (
                WHERE COALESCE((r.calculation_snapshot->>'scheduled')::boolean,false)
                  AND NOT COALESCE((r.calculation_snapshot->>'holiday')::boolean,false)
              )::numeric(8,2) AS scheduled_working_days,
              COALESCE(sum(r.payable_days) FILTER (
                WHERE COALESCE((r.calculation_snapshot->>'scheduled')::boolean,false)
                  AND NOT COALESCE((r.calculation_snapshot->>'holiday')::boolean,false)
              ),0)::numeric(8,2) AS payable_working_days,
              COALESCE(sum(r.lop_days) FILTER (
                WHERE COALESCE((r.calculation_snapshot->>'scheduled')::boolean,false)
                  AND NOT COALESCE((r.calculation_snapshot->>'holiday')::boolean,false)
              ),0)::numeric(8,2) AS lop_working_days
       FROM core_attendance_daily_results r
       JOIN core_employees e ON e.tenant_id=r.tenant_id AND e.id=r.employee_id
       WHERE r.tenant_id=$1 AND r.work_date BETWEEN $2::date AND $3::date
         AND (e.hire_date IS NULL OR r.work_date>=e.hire_date)
       GROUP BY r.employee_id`,
      [tenantId,periodStart,periodEnd],
    );
    const attendanceByEmployee=new Map(attendance.rows.map(row=>[String(row.employee_id),row]));
    const adjustmentResult=await client.query<
      EncryptedPayDetails&{id:string;employee_id:string;adjustment_type:"advance_recovery"|"deduction"}
    >(
      `SELECT id,employee_id,adjustment_type,ciphertext,nonce,
              authentication_tag AS tag,key_id
       FROM core_employee_payroll_adjustments
       WHERE tenant_id=$1 AND run_id=$2 AND status='active'
       ORDER BY employee_id,created_at,id`,
      [tenantId,runId],
    );
    const adjustmentsByEmployee=new Map<string,PayrollAdjustmentRecord[]>();
    for(const row of adjustmentResult.rows){
      const details=decryptEmployeePayrollAdjustment(tenantId,row.employee_id,row.id,row);
      const items=adjustmentsByEmployee.get(row.employee_id)??[];
      items.push({
        id:row.id,employee_id:row.employee_id,adjustment_type:row.adjustment_type,
        amount:details.amount,description:details.description,
      });
      adjustmentsByEmployee.set(row.employee_id,items);
    }
    const grouped=new Map<string,typeof employees.rows>();
    for(const row of employees.rows){
      const list=grouped.get(String(row.id))??[];
      list.push(row);
      grouped.set(String(row.id),list);
    }
    const items:PayrollBatchItem[]=[];
    for(const rows of grouped.values()){
      const employee=rows[0]!;
      const employeeId=String(employee.id);
      const attendanceTotals=attendanceByEmployee.get(employeeId);
      const scheduledDays=Number(attendanceTotals?.scheduled_working_days??0);
      const payableDays=Number(attendanceTotals?.payable_working_days??0);
      const lopDays=Number(attendanceTotals?.lop_working_days??0);
      const adjustments=adjustmentsByEmployee.get(employeeId)??[];
      const salaryLines:SalaryCalculationLine[]=rows.filter(row=>row.component_code!=null).map(row=>({
        component_code:String(row.component_code),
        component_name:String(row.component_name),
        component_type:row.component_type as SalaryCalculationLine["component_type"],
        calculation_method:row.calculation_method as SalaryCalculationLine["calculation_method"],
        rounding_rule:row.rounding_rule as SalaryCalculationLine["rounding_rule"],
        prorate_by_paid_days:row.prorate_by_paid_days as boolean|null,
        fixed_monthly_amount:row.fixed_monthly_amount==null?null:String(row.fixed_monthly_amount),
        percent_of_ctc:row.percent_of_ctc==null?null:String(row.percent_of_ctc),
        formula:row.formula==null?null:String(row.formula),
      }));
      let monthlyCtc:string|null=null;
      let annualCtcValue:string|null=null;
      let grossAmount:string|null=null;
      let salaryDeductionsAmount:string|null=null;
      let additionalDeductionsAmount="0.00";
      let deductionsAmount:string|null=null;
      let netAmount:string|null=null;
      let lines:PayrollBatchItem["lines"]=[];
      let reason:string|null=null;
      const alreadyProcessed=Boolean(employee.already_processed);
      if(employee.hire_date&&toIsoDate(employee.hire_date)>periodEnd)reason="Employee’s hire date is after this payroll period.";
      else if(!employee.salary_structure_id)reason="Assign a salary structure to this employee.";
      else if(!employee.active_structure_id)reason="The assigned salary structure is not active for the full payroll month.";
      else if(!employee.ctc_ciphertext)reason="Enter this employee’s annual CTC in Pay Structure.";
      else if(!attendanceTotals)reason="No locked attendance working-day totals exist for this employee.";
      else if(scheduledDays<=0)reason="This employee has no scheduled working days in the payroll month.";
      else if(!salaryLines.length)reason="The active salary structure has no calculation lines.";
      else if(String(employee.currency_code)!=="INR")reason="Payroll processing currently supports INR salary structures only.";
      if(!reason){
        try{
          const annualCtc=decryptEmployeeAnnualCtc(tenantId,employeeId,{
            ciphertext:employee.ctc_ciphertext as Buffer,
            nonce:employee.ctc_nonce as Buffer,
            tag:employee.ctc_tag as Buffer,
            key_id:String(employee.ctc_key_id),
          });
          annualCtcValue=annualCtc;
          const base=calculateEmployeePayrollAmounts(Number(annualCtc),salaryLines);
          monthlyCtc=base.monthly_ctc;
          const adjustmentTotal=adjustments.reduce(
            (sum,adjustment)=>sum+moneyToPaise(adjustment.amount),0n,
          );
          additionalDeductionsAmount=paiseToMoney(adjustmentTotal);
          const calculated=calculateProratedPayrollAmounts(
            base,payableDays,scheduledDays,additionalDeductionsAmount,
          );
          grossAmount=calculated.gross_amount;
          salaryDeductionsAmount=calculated.salary_deductions_amount;
          additionalDeductionsAmount=calculated.additional_deductions_amount;
          deductionsAmount=calculated.deductions_amount;
          netAmount=calculated.net_amount;
          lines=calculated.lines.map(line=>({
            component_code:line.component_code,
            component_name:line.component_name,
            component_type:line.component_type,
            monthly_amount:line.monthly_amount,
            payroll_amount:line.payroll_amount,
          }));
        }catch(error){
          reason=error instanceof Error?error.message:"Payroll values could not be calculated.";
        }
      }
      const eligible=!reason;
      items.push({
        employee_id:employeeId,
        employee_code:String(employee.employee_code),
        full_name:String(employee.full_name),
        department_name:employee.department_name==null?null:String(employee.department_name),
        employee_status:employee.employee_status as PayrollBatchItem["employee_status"],
        salary_structure:employee.active_structure_id?{
          code:String(employee.structure_code),name:String(employee.structure_name),
        }:null,
        eligible,
        can_process:eligible&&!alreadyProcessed,
        already_processed:alreadyProcessed,
        reason,
        annual_ctc:annualCtcValue,
        monthly_ctc:monthlyCtc,
        scheduled_working_days:scheduledDays.toFixed(2),
        payable_working_days:payableDays.toFixed(2),
        lop_working_days:lopDays.toFixed(2),
        gross_amount:grossAmount,
        salary_deductions_amount:salaryDeductionsAmount,
        additional_deductions_amount:additionalDeductionsAmount,
        deductions_amount:deductionsAmount,
        net_amount:netAmount,
        adjustments,
        lines,
      });
    }
    return {
      period:periodStart.slice(0,7),
      basis:"working_days" as const,
      items,
      eligible_count:items.filter(item=>item.can_process).length,
    };
  }

  private requireEditable(status: string) {
    if (!["draft", "changes_requested"].includes(status)) {
      throw new ConflictException("Payroll entries can only change in a draft or returned run.");
    }
  }

  private requireTenant(user: CoreUser) {
    if (!user.tenantId) throw new ForbiddenException("A workspace owner account is required.");
    return user.tenantId;
  }

  private requireManager(user: CoreUser) {
    if (!user.tenantId || (!managers.has(user.role) && !hasAnyExplicitPermission(user, [
      "hrms.payroll.view", "hrms.payroll.create", "hrms.payroll.edit",
      "hrms.payroll.submit", "hrms.payroll.approve", "hrms.payroll.lock",
    ]))) {
      throw new ForbiddenException("Only workspace administrators can manage payroll.");
    }
  }

  private requireSuperAdmin(user: CoreUser) {
    if (!user.tenantId || user.activeRoleCode !== "super_admin") {
      throw new ForbiddenException("Only the workspace Super Admin can reverse a locked payroll run.");
    }
  }

  private requireSensitivePayrollAccess(user: CoreUser) {
    if (!user.tenantId || (!["owner","admin","payroll_admin"].includes(user.role) &&
        !hasExplicitPermission(user,"hrms.payroll.salary_details"))) {
      throw new ForbiddenException("Salary details are available only to the owner or Payroll Admin.");
    }
  }

  private async audit(
    user: CoreUser,
    tenantId: string,
    action: string,
    entity: string,
    entityId: string,
    afterValue: Record<string, unknown>,
    ip: string,
  ) {
    await this.parentDb.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,after_value,ip_address)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,NULLIF($7,'')::inet)`,
      [user.id, tenantId, action, entity, entityId, JSON.stringify(afterValue), ip],
    );
  }

  private requireEmployee(user:CoreUser){
    if(!user.tenantId||(user.role!=="employee"&&!hasOwnRecordPermission(user,["hrms.payroll.self_view"]))){
      throw new ForbiddenException("Employee payroll records are available only to the linked employee.");
    }
  }
}
