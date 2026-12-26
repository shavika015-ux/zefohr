import {
  BadRequestException,ConflictException,ForbiddenException,Inject,Injectable,NotFoundException,
} from "@nestjs/common";
import {TenantDbService} from "../../database/tenant-db.service.js";
import type {CoreUser} from "../core/core.service.js";
import {hasExplicitPermission} from "../../security/user-permissions.js";
import {
  calculateSalaryBreakdown,type SalaryCalculationLine,validateSalaryStructureFormulas,
} from "./salary-structure-calculator.js";
import type {
  EmployeePayStructureInput,SalaryStructureCreate,SalaryStructureImport,SalaryStructurePreview,
} from "./payroll.schema.js";
import {salaryStructureCreateSchema} from "./payroll.schema.js";
import {
  encodeCsvRow,parseSalaryStructureCsv,protectSpreadsheetText,restoreSpreadsheetText,salaryStructureCsvHeaders,
} from "./salary-structure-csv.js";
import {decryptEmployeeAnnualCtc,encryptEmployeeAnnualCtc} from "./payroll-crypto.js";
import {moneyToPaise,paiseToMoney} from "./payroll.schema.js";

const allowedRoles=new Set(["owner","admin","hr_admin","payroll_admin"]);
type Action="view"|"create"|"edit"|"deactivate";
type StructureLineInput=SalaryStructureCreate["lines"][number];
type ResolvedStructureLine=SalaryCalculationLine&{
  pay_component_id:string;display_order:number;fixed_monthly_amount:string|null;
  percent_of_ctc:string|null;formula:string|null;
};
type PreparedImportStructure={input:SalaryStructureCreate;lines:ResolvedStructureLine[];sourceRows:number[]};
type ImportValidationResult={structures:PreparedImportStructure[];errors:{row:number;message:string}[]};
const validDate=(value:string|null)=>{
  if(value===null)return true;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const date=new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
};

@Injectable()
export class SalaryStructuresService{
  constructor(@Inject(TenantDbService) private readonly tenantDb:TenantDbService){}

  private tenant(user:CoreUser){
    if(!allowedRoles.has(user.role)&&!hasExplicitPermission(user,"hrms.payroll.setup"))
      throw new ForbiddenException("You do not have permission to access salary structures.");
    if(!user.tenantId)throw new ForbiddenException("Choose a workspace before managing salary structures.");
    return user.tenantId;
  }

  private async allow(client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>},user:CoreUser,action:Action){
    if(hasExplicitPermission(user,"hrms.payroll.setup"))return;
    const override=await client.query(
      `SELECT allowed FROM core_master_action_permissions
       WHERE tenant_id=$1 AND master_key='salary-structures' AND role_code=$2 AND action=$3`,
      [user.tenantId,user.role,action],
    );
    if(override.rows[0]?.allowed===false)throw new ForbiddenException("You do not have permission to manage salary structures.");
  }

  list(user:CoreUser,companyId?:string){
    const tenantId=this.tenant(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      await this.allow(client,user,"view");
      const result=await client.query(
        `SELECT s.id,s.company_id,s.grade_id,NULLIF(to_jsonb(s)->>'employment_type','') AS employment_type,
                s.code,s.name,s.description,s.currency_code,s.status,
                s.effective_from::text AS effective_from,s.effective_to::text AS effective_to,s.created_at,s.updated_at,
                c.code AS company_code,COALESCE(c.trade_name,c.legal_name,c.code) AS company_name,
                g.code AS grade_code,g.name AS grade_name,
                (SELECT count(*)::int FROM core_salary_structure_lines l
                 WHERE l.tenant_id=s.tenant_id AND l.salary_structure_id=s.id) AS component_count
         FROM core_salary_structures s
         JOIN core_legal_entities c ON c.tenant_id=s.tenant_id AND c.id=s.company_id
         LEFT JOIN core_grades g ON g.tenant_id=s.tenant_id AND g.company_id=s.company_id AND g.id=s.grade_id
         WHERE s.tenant_id=$1 AND ($2::uuid IS NULL OR s.company_id=$2)
         ORDER BY c.trade_name NULLS LAST,c.legal_name NULLS LAST,g.name,s.name,s.id`,
        [tenantId,companyId??null],
      );
      return {items:result.rows};
    });
  }

  exportCsv(user:CoreUser,companyId:string){
    const tenantId=this.tenant(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      await this.allow(client,user,"view");
      const company=await client.query(
        "SELECT code FROM core_legal_entities WHERE tenant_id=$1 AND id=$2",
        [tenantId,companyId],
      );
      if(!company.rows[0])throw new NotFoundException("Company not found.");
      const result=await client.query(
        `SELECT c.code AS company_code,g.code AS grade_code,
                NULLIF(to_jsonb(s)->>'employment_type','') AS employment_type,
                s.code AS template_code,s.name AS template_name,
                s.description,s.currency_code,s.status,s.effective_from::text AS effective_from,s.effective_to::text AS effective_to,
                pc.code AS component_code,l.display_order,l.calculation_method,l.fixed_monthly_amount,
                l.percent_of_ctc,l.formula
         FROM core_salary_structures s
         JOIN core_legal_entities c ON c.tenant_id=s.tenant_id AND c.id=s.company_id
         LEFT JOIN core_grades g ON g.tenant_id=s.tenant_id AND g.company_id=s.company_id AND g.id=s.grade_id
         LEFT JOIN core_salary_structure_lines l
           ON l.tenant_id=s.tenant_id AND l.company_id=s.company_id AND l.salary_structure_id=s.id
         LEFT JOIN core_pay_components pc ON pc.tenant_id=l.tenant_id AND pc.id=l.pay_component_id
         WHERE s.tenant_id=$1 AND s.company_id=$2
         ORDER BY s.code,l.display_order,l.id`,
        [tenantId,companyId],
      );
      const csv=[
        encodeCsvRow(salaryStructureCsvHeaders),
        ...result.rows.map(row=>encodeCsvRow([
          row.company_code,row.grade_code,row.employment_type,row.template_code,protectSpreadsheetText(row.template_name),
          protectSpreadsheetText(row.description),row.currency_code,
          row.status,row.effective_from,row.effective_to,row.component_code,row.display_order,
          row.calculation_method,row.fixed_monthly_amount,row.percent_of_ctc,row.formula,
        ])),
      ].join("\r\n");
      const companyCode=String(company.rows[0].code).toLowerCase().replace(/[^a-z0-9_-]/g,"-");
      return {csv,filename:`salary-structures-${companyCode}.csv`};
    });
  }

  previewImport(user:CoreUser,input:SalaryStructureImport){
    const tenantId=this.tenant(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      await this.allow(client,user,"create");
      const result=await this.validateImport(client,tenantId,input);
      return {
        valid:result.errors.length===0&&result.structures.length>0,
        template_count:result.structures.length,
        line_count:result.structures.reduce((sum,item)=>sum+item.lines.length,0),
        templates:result.structures.map(item=>({
          code:item.input.code,name:item.input.name,component_count:item.lines.length,
          source_rows:item.sourceRows,
        })),
        errors:result.errors,
      };
    });
  }

  commitImport(user:CoreUser,input:SalaryStructureImport){
    const tenantId=this.tenant(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      await this.allow(client,user,"create");
      const prepared=await this.validateImport(client,tenantId,input);
      if(prepared.errors.length||prepared.structures.length===0){
        throw new BadRequestException({
          message:"The CSV did not pass validation. Review the row errors and preview it again.",
          errors:prepared.errors.length?prepared.errors:[{row:1,message:"Add at least one salary template to import."}],
        });
      }
      const hasEmploymentTypeTarget=await this.employmentTypeTargetReady(client);
      const created=[];
      for(const item of prepared.structures){
        if(!hasEmploymentTypeTarget&&item.input.employment_type)
          throw new ConflictException("Employee-type salary templates need the approved Payroll setup migration.");
        const inserted=hasEmploymentTypeTarget
          ?await client.query(
            `INSERT INTO core_salary_structures
              (tenant_id,company_id,grade_id,employment_type,code,name,description,currency_code,status,effective_from,effective_to,created_by,updated_by)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12)
             RETURNING id`,
            [tenantId,item.input.company_id,item.input.grade_id,item.input.employment_type,item.input.code,item.input.name,
              item.input.description,item.input.currency_code,item.input.status,item.input.effective_from,
              item.input.effective_to,user.id],
          )
          :await client.query(
            `INSERT INTO core_salary_structures
              (tenant_id,company_id,grade_id,code,name,description,currency_code,status,effective_from,effective_to,created_by,updated_by)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11)
             RETURNING id`,
            [tenantId,item.input.company_id,item.input.grade_id,item.input.code,item.input.name,
              item.input.description,item.input.currency_code,item.input.status,item.input.effective_from,
              item.input.effective_to,user.id],
          );
        const id=String(inserted.rows[0]!.id);
        await this.replaceLines(client,tenantId,item.input.company_id,id,item.lines);
        const after=await this.load(client,tenantId,id);
        await this.writeAudit(client,user,tenantId,id,"imported",null,after);
        created.push(after);
      }
      return {items:created};
    });
  }

  get(user:CoreUser,id:string){
    const tenantId=this.tenant(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      await this.allow(client,user,"view");
      return this.load(client,tenantId,id);
    });
  }

  audit(user:CoreUser,id:string){
    const tenantId=this.tenant(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      await this.allow(client,user,"view");
      const exists=await client.query(
        "SELECT 1 FROM core_salary_structures WHERE tenant_id=$1 AND id=$2",
        [tenantId,id],
      );
      if(!exists.rowCount)throw new NotFoundException("Salary structure not found.");
      const result=await client.query(
        `SELECT id,action,actor_user_id,changed_fields,before_value,after_value,created_at
         FROM core_master_audit WHERE tenant_id=$1 AND master_key='salary-structures' AND record_id=$2
         ORDER BY created_at DESC,id DESC LIMIT 100`,
        [tenantId,id],
      );
      return {items:result.rows};
    });
  }

  async create(user:CoreUser,input:SalaryStructureCreate){
    const tenantId=this.tenant(user);
    if(input.status==="inactive")throw new BadRequestException("Create a salary structure as a draft or activate it after review.");
    return this.tenantDb.withTenantTransaction(async(client)=>{
      await this.allow(client,user,"create");
      await this.assertCompanyAndGrade(client,tenantId,input.company_id,input.grade_id);
      const lines=await this.resolveLines(client,tenantId,input.lines);
      this.assertActiveLines(input.status,lines);
      await this.assertNoDateOverlap(client,tenantId,input);
      const hasEmploymentTypeTarget=await this.employmentTypeTargetReady(client);
      if(!hasEmploymentTypeTarget&&input.employment_type)
        throw new ConflictException("Employee-type salary templates need the approved Payroll setup migration.");
      const inserted=hasEmploymentTypeTarget
        ?await client.query(
          `INSERT INTO core_salary_structures
            (tenant_id,company_id,grade_id,employment_type,code,name,description,currency_code,status,effective_from,effective_to,created_by,updated_by)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12)
           RETURNING id`,
          [tenantId,input.company_id,input.grade_id,input.employment_type,input.code,input.name,input.description,
            input.currency_code,input.status,input.effective_from,input.effective_to,user.id],
        )
        :await client.query(
          `INSERT INTO core_salary_structures
            (tenant_id,company_id,grade_id,code,name,description,currency_code,status,effective_from,effective_to,created_by,updated_by)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11)
           RETURNING id`,
          [tenantId,input.company_id,input.grade_id,input.code,input.name,input.description,
            input.currency_code,input.status,input.effective_from,input.effective_to,user.id],
        );
      const id=String(inserted.rows[0]!.id);
      await this.replaceLines(client,tenantId,input.company_id,id,lines);
      const after=await this.load(client,tenantId,id);
      await this.writeAudit(client,user,tenantId,id,"created",null,after);
      return after;
    });
  }

  async update(user:CoreUser,id:string,input:SalaryStructureCreate){
    const tenantId=this.tenant(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      const existingResult=await client.query(
        `SELECT id,company_id,grade_id,NULLIF(to_jsonb(core_salary_structures)->>'employment_type','') AS employment_type,
                status,effective_from,effective_to
         FROM core_salary_structures WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
        [tenantId,id],
      );
      const existing=existingResult.rows[0];
      if(!existing)throw new NotFoundException("Salary structure not found.");
      await this.allow(client,user,input.status==="inactive"?"deactivate":"edit");
      if(String(existing.company_id)!==input.company_id)
        throw new ConflictException("A salary structure cannot be moved to another company.");
      if(input.status==="inactive"&&existing.status!=="inactive"){
        const assigned=await client.query(
          "SELECT 1 FROM core_employees WHERE tenant_id=$1 AND salary_structure_id=$2 LIMIT 1",
          [tenantId,id],
        );
        if(assigned.rowCount)throw new ConflictException("Reassign employees before deactivating this salary structure.");
      }
      await this.assertCompanyAndGrade(client,tenantId,input.company_id,input.grade_id);
      const existingLines=await client.query<{pay_component_id:string}>(
        "SELECT pay_component_id FROM core_salary_structure_lines WHERE tenant_id=$1 AND salary_structure_id=$2",
        [tenantId,id],
      );
      const previouslySelectedComponents=existingLines.rows.map((line)=>String(line.pay_component_id));
      const lines=await this.resolveLines(client,tenantId,input.lines,previouslySelectedComponents);
      this.assertActiveLines(input.status,lines);
      await this.assertNoDateOverlap(client,tenantId,input,id);
      const before=await this.load(client,tenantId,id);
      const hasEmploymentTypeTarget=await this.employmentTypeTargetReady(client);
      if(!hasEmploymentTypeTarget&&input.employment_type)
        throw new ConflictException("Employee-type salary templates need the approved Payroll setup migration.");
      if(hasEmploymentTypeTarget){
        await client.query(
          `UPDATE core_salary_structures SET grade_id=$3,employment_type=$4,code=$5,name=$6,description=$7,currency_code=$8,
             status=$9,effective_from=$10,effective_to=$11,updated_by=$12,updated_at=now()
           WHERE tenant_id=$1 AND id=$2`,
          [tenantId,id,input.grade_id,input.employment_type,input.code,input.name,input.description,input.currency_code,
            input.status,input.effective_from,input.effective_to,user.id],
        );
      }else{
        await client.query(
          `UPDATE core_salary_structures SET grade_id=$3,code=$4,name=$5,description=$6,currency_code=$7,
             status=$8,effective_from=$9,effective_to=$10,updated_by=$11,updated_at=now()
           WHERE tenant_id=$1 AND id=$2`,
          [tenantId,id,input.grade_id,input.code,input.name,input.description,input.currency_code,
            input.status,input.effective_from,input.effective_to,user.id],
        );
      }
      await this.replaceLines(client,tenantId,input.company_id,id,lines);
      const after=await this.load(client,tenantId,id);
      await this.writeAudit(client,user,tenantId,id,input.status==="inactive"?"deactivated":"updated",before,after);
      return after;
    });
  }

  async preview(user:CoreUser,input:SalaryStructurePreview){
    const tenantId=this.tenant(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      await this.allow(client,user,"view");
      await this.assertCompanyAndGrade(client,tenantId,input.company_id,null);
      const lines=await this.resolveLines(client,tenantId,input.lines,input.lines.map((line)=>line.pay_component_id));
      try{
        return calculateSalaryBreakdown(Number(input.annual_ctc),lines);
      }catch(error){
        throw new BadRequestException(error instanceof Error?error.message:"Check the salary structure formula.");
      }
    });
  }

  getEmployeePayStructure(user:CoreUser,employeeId:string){
    const tenantId=this.tenant(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      await this.allow(client,user,"view");
      const employeeResult=await client.query(
        `SELECT e.id,e.company_id,e.pay_group_id,e.salary_structure_id,e.employment_type,d.grade_id AS employee_grade_id
         FROM core_employees e
         LEFT JOIN core_designations d ON d.tenant_id=e.tenant_id AND d.company_id=e.company_id AND d.id=e.designation_id
         WHERE e.tenant_id=$1 AND e.id=$2`,
        [tenantId,employeeId],
      );
      const employee=employeeResult.rows[0];
      if(!employee)throw new NotFoundException("Employee not found.");
      const [groups,structures]=await Promise.all([
        client.query(
          `SELECT id,code,name,currency_code,pay_frequency,archived_at
           FROM core_pay_groups WHERE tenant_id=$1 AND (archived_at IS NULL OR id=$2)
           ORDER BY archived_at NULLS FIRST,name,id`,
          [tenantId,employee.pay_group_id??null],
        ),
        employee.company_id?client.query(
          `SELECT s.id,s.code,s.name,s.grade_id,
                  NULLIF(to_jsonb(s)->>'employment_type','') AS employment_type,
                  g.name AS grade_name,s.currency_code,s.status,
                  s.effective_from::text AS effective_from,s.effective_to::text AS effective_to
           FROM core_salary_structures s
           LEFT JOIN core_grades g ON g.tenant_id=s.tenant_id AND g.company_id=s.company_id AND g.id=s.grade_id
           WHERE s.tenant_id=$1 AND s.company_id=$2
             AND ((s.grade_id IS NOT NULL AND ($3::uuid IS NULL OR s.grade_id=$3))
               OR (s.grade_id IS NULL AND NULLIF(to_jsonb(s)->>'employment_type','')=$5)
               OR s.id=$4)
             AND ((s.status='active' AND (s.effective_from IS NULL OR s.effective_from<=CURRENT_DATE)
                   AND (s.effective_to IS NULL OR s.effective_to>=CURRENT_DATE))
                  OR s.id=$4)
           ORDER BY s.status='active' DESC,g.name NULLS LAST,NULLIF(to_jsonb(s)->>'employment_type',''),s.name,s.id`,
          [tenantId,employee.company_id,employee.employee_grade_id??null,employee.salary_structure_id??null,employee.employment_type],
        ):Promise.resolve({rows:[] as Record<string,unknown>[],rowCount:0}),
      ]);
      const ctcStorage=await client.query(
        "SELECT to_regclass('public.core_employee_pay_ctc') IS NOT NULL AS ready",
      );
      const annualCtcReady=Boolean(ctcStorage.rows[0]?.ready);
      const encryptedCtc=annualCtcReady?await client.query(
        `SELECT ciphertext,nonce,authentication_tag,key_id
         FROM core_employee_pay_ctc WHERE tenant_id=$1 AND employee_id=$2`,
        [tenantId,employeeId],
      ):null;
      const ctcRow=encryptedCtc?.rows[0];
      return {
        company_id:employee.company_id??null,
        employee_grade_id:employee.employee_grade_id??null,
        employment_type:employee.employment_type,
        pay_group_id:employee.pay_group_id??null,
        salary_structure_id:employee.salary_structure_id??null,
        annual_ctc:ctcRow?decryptEmployeeAnnualCtc(tenantId,employeeId,{
          ciphertext:ctcRow.ciphertext as Buffer,
          nonce:ctcRow.nonce as Buffer,
          tag:ctcRow.authentication_tag as Buffer,
          key_id:String(ctcRow.key_id),
        }):null,
        annual_ctc_ready:annualCtcReady,
        pay_groups:groups.rows,
        salary_structures:structures.rows,
      };
    });
  }

  async updateEmployeePayStructure(user:CoreUser,employeeId:string,input:EmployeePayStructureInput){
    const tenantId=this.tenant(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      await this.allow(client,user,"edit");
      const employeeResult=await client.query(
        `SELECT e.id,e.company_id,e.pay_group_id,e.salary_structure_id,e.employment_type,d.grade_id AS employee_grade_id
         FROM core_employees e
         LEFT JOIN core_designations d ON d.tenant_id=e.tenant_id AND d.company_id=e.company_id AND d.id=e.designation_id
         WHERE e.tenant_id=$1 AND e.id=$2 FOR UPDATE OF e`,
        [tenantId,employeeId],
      );
      const employee=employeeResult.rows[0];
      if(!employee)throw new NotFoundException("Employee not found.");
      const hasAnnualCtc=Object.hasOwn(input,"annual_ctc");
      let beforeAnnualCtc:string|null=null;
      if(hasAnnualCtc){
        const ctcStorage=await client.query(
          "SELECT to_regclass('public.core_employee_pay_ctc') IS NOT NULL AS ready",
        );
        if(!ctcStorage.rows[0]?.ready){
          throw new ConflictException("Employee CTC storage needs tenant migration 034 applied.");
        }
        const encryptedCtc=await client.query(
          `SELECT ciphertext,nonce,authentication_tag,key_id
           FROM core_employee_pay_ctc WHERE tenant_id=$1 AND employee_id=$2`,
          [tenantId,employeeId],
        );
        const ctcRow=encryptedCtc.rows[0];
        if(ctcRow)beforeAnnualCtc=decryptEmployeeAnnualCtc(tenantId,employeeId,{
          ciphertext:ctcRow.ciphertext as Buffer,
          nonce:ctcRow.nonce as Buffer,
          tag:ctcRow.authentication_tag as Buffer,
          key_id:String(ctcRow.key_id),
        });
      }
      if(input.pay_group_id&&input.pay_group_id!==employee.pay_group_id){
        const group=await client.query(
          "SELECT 1 FROM core_pay_groups WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL",
          [tenantId,input.pay_group_id],
        );
        if(!group.rowCount)throw new ConflictException("Choose an active pay group in this workspace.");
      }
      if(input.salary_structure_id&&input.salary_structure_id!==employee.salary_structure_id){
        if(!employee.company_id)throw new ConflictException("Assign the employee to a company before assigning a salary structure.");
        const structure=await client.query(
          `SELECT grade_id,NULLIF(to_jsonb(core_salary_structures)->>'employment_type','') AS employment_type
           FROM core_salary_structures
           WHERE tenant_id=$1 AND company_id=$2 AND id=$3 AND status='active'
             AND (effective_from IS NULL OR effective_from<=CURRENT_DATE)
             AND (effective_to IS NULL OR effective_to>=CURRENT_DATE)`,
          [tenantId,employee.company_id,input.salary_structure_id],
        );
        if(!structure.rowCount)throw new ConflictException("Choose an active salary structure for this employee's company.");
        if(structure.rows[0]!.employment_type&&structure.rows[0]!.employment_type!==employee.employment_type)
          throw new ConflictException("Choose a salary structure that matches the employee type.");
        if(structure.rows[0]!.grade_id&&employee.employee_grade_id&&structure.rows[0]!.grade_id!==employee.employee_grade_id)
          throw new ConflictException("Choose a salary structure that matches the employee's designation grade.");
      }
      const before={
        pay_group_id:employee.pay_group_id??null,
        salary_structure_id:employee.salary_structure_id??null,
        annual_ctc_configured:beforeAnnualCtc!==null,
      };
      const after={
        pay_group_id:input.pay_group_id,
        salary_structure_id:input.salary_structure_id,
        annual_ctc_configured:hasAnnualCtc?(input.annual_ctc!==null):beforeAnnualCtc!==null,
      };
      const changed=[
        ...(["pay_group_id","salary_structure_id"] as const).filter(key=>before[key]!==after[key]),
        ...(hasAnnualCtc&&input.annual_ctc!==beforeAnnualCtc?["annual_ctc"]:[]),
      ];
      if(changed.includes("pay_group_id")||changed.includes("salary_structure_id")){
        await client.query(
          `UPDATE core_employees SET pay_group_id=$3,salary_structure_id=$4,updated_at=now()
           WHERE tenant_id=$1 AND id=$2`,
          [tenantId,employeeId,input.pay_group_id,input.salary_structure_id],
        );
      }
      if(hasAnnualCtc&&input.annual_ctc!==beforeAnnualCtc){
        if(input.annual_ctc===undefined){
          throw new BadRequestException("Provide an annual CTC value or clear the field.");
        }else if(input.annual_ctc===null){
          await client.query(
            "DELETE FROM core_employee_pay_ctc WHERE tenant_id=$1 AND employee_id=$2",
            [tenantId,employeeId],
          );
        }else{
          const annualCtc=paiseToMoney(moneyToPaise(input.annual_ctc));
          const encrypted=encryptEmployeeAnnualCtc(tenantId,employeeId,annualCtc);
          await client.query(
            `INSERT INTO core_employee_pay_ctc
              (tenant_id,employee_id,ciphertext,nonce,authentication_tag,key_id,created_by,updated_by)
             VALUES($1,$2,$3,$4,$5,$6,$7,$7)
             ON CONFLICT(tenant_id,employee_id) DO UPDATE SET
               ciphertext=EXCLUDED.ciphertext,nonce=EXCLUDED.nonce,
               authentication_tag=EXCLUDED.authentication_tag,key_id=EXCLUDED.key_id,
               updated_by=EXCLUDED.updated_by,updated_at=now()`,
            [tenantId,employeeId,encrypted.ciphertext,encrypted.nonce,encrypted.tag,encrypted.key_id,user.id],
          );
        }
      }
      if(changed.length){
        await client.query(
          `INSERT INTO core_master_audit
            (tenant_id,master_key,record_id,actor_user_id,action,changed_fields,before_value,after_value)
           VALUES($1,'employee-pay-structure',$2,$3,'updated',$4::text[],$5::jsonb,$6::jsonb)`,
          [tenantId,employeeId,user.id,changed,JSON.stringify(before),JSON.stringify(after)],
        );
      }
      return {
        pay_group_id:input.pay_group_id,
        salary_structure_id:input.salary_structure_id,
      };
    });
  }

  private async validateImport(
    client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>},
    tenantId:string,input:SalaryStructureImport,
  ):Promise<ImportValidationResult>{
    const parsed=parseSalaryStructureCsv(input.csv.replace(/^\uFEFF/,""));
    const errors=[...parsed.errors];
    if(!parsed.rows.length)return {structures:[],errors:errors.length?errors:[{row:1,message:"The CSV has no header or data rows."}]};
    const header=parsed.rows[0]!;
    const normalizedHeaders=header.values.map(value=>value.trim().toLowerCase());
    if(normalizedHeaders.length!==salaryStructureCsvHeaders.length||
       normalizedHeaders.some((value,index)=>value!==salaryStructureCsvHeaders[index])){
      return {structures:[],errors:[...errors,{row:header.row,message:`Use the salary template CSV columns in this order: ${salaryStructureCsvHeaders.join(", ")}.`}]};
    }
    if(errors.length)return {structures:[],errors};

    await this.assertCompanyAndGrade(client,tenantId,input.company_id,null);
    const companyResult=await client.query(
      "SELECT code FROM core_legal_entities WHERE tenant_id=$1 AND id=$2",
      [tenantId,input.company_id],
    );
    const companyCode=String(companyResult.rows[0]!.code).toLowerCase();
    const bodyRows=parsed.rows.slice(1);
    if(!bodyRows.length)return {structures:[],errors:[{row:header.row+1,message:"Add at least one salary template row."}]};

    const groups=new Map<string,Array<{row:number;fields:Record<string,string>}>>();
    for(const source of bodyRows){
      if(source.values.length!==salaryStructureCsvHeaders.length){
        errors.push({row:source.row,message:`Expected ${salaryStructureCsvHeaders.length} columns but found ${source.values.length}.`});
        continue;
      }
      const fields=Object.fromEntries(salaryStructureCsvHeaders.map((key,index)=>[key,source.values[index]??""])) as Record<typeof salaryStructureCsvHeaders[number],string>;
      fields.template_name=restoreSpreadsheetText(fields.template_name);
      fields.description=restoreSpreadsheetText(fields.description);
      const code=fields.template_code.trim().toLowerCase();
      if(!code){
        errors.push({row:source.row,message:"Template code is required so this row can be grouped with its component lines."});
        continue;
      }
      const rows=groups.get(code)??[];
      rows.push({row:source.row,fields});
      groups.set(code,rows);
    }
    if(groups.size>200){
      const excess=[...groups.entries()].slice(200);
      for(const [,rows] of excess){
        for(const item of rows)errors.push({row:item.row,message:"An import can contain no more than 200 salary templates."});
      }
      for(const [code] of excess)groups.delete(code);
    }

    const gradesResult=await client.query(
      `SELECT id,code FROM core_grades
       WHERE tenant_id=$1 AND company_id=$2 AND status='active'
         AND (effective_from IS NULL OR effective_from<=CURRENT_DATE)
         AND (effective_to IS NULL OR effective_to>=CURRENT_DATE)`,
      [tenantId,input.company_id],
    );
    const grades=new Map(gradesResult.rows.map(row=>[String(row.code).toLowerCase(),String(row.id)]));
    const componentsResult=await client.query(
      "SELECT id,code FROM core_pay_components WHERE tenant_id=$1 AND archived_at IS NULL AND is_active=true",
      [tenantId],
    );
    const components=new Map(componentsResult.rows.map(row=>[String(row.code).toLowerCase(),String(row.id)]));
    const existingCodes=[...groups.keys()];
    const existingResult=existingCodes.length?await client.query(
      `SELECT code FROM core_salary_structures
       WHERE tenant_id=$1 AND company_id=$2 AND code=ANY($3::text[])`,
      [tenantId,input.company_id,existingCodes],
    ):{rows:[] as Record<string,unknown>[],rowCount:0};
    const existing=new Set(existingResult.rows.map(row=>String(row.code).toLowerCase()));
    const structures:PreparedImportStructure[]=[];
    for(const [code,sourceRows] of groups){
      const first=sourceRows[0]!;
      const rowNumbers=sourceRows.map(item=>item.row);
      const metadata=["company_code","grade_code","employment_type","template_name","description","currency_code","status","effective_from","effective_to"];
      for(const item of sourceRows.slice(1)){
        const changed=metadata.find(field=>item.fields[field]!==first.fields[field]);
        if(changed)errors.push({row:item.row,message:`Template ${code} has inconsistent ${changed} values across its rows.`});
      }
      if(sourceRows.some(item=>item.fields.company_code.trim().toLowerCase()!==companyCode)){
        for(const item of sourceRows.filter(row=>row.fields.company_code.trim().toLowerCase()!==companyCode))
          errors.push({row:item.row,message:"Company code does not match the selected company."});
      }
      const gradeCode=first.fields.grade_code.trim();
      const employmentType=first.fields.employment_type.trim().toLowerCase()||null;
      const gradeId=gradeCode?grades.get(gradeCode.toLowerCase()):null;
      if(gradeCode&&!gradeId)errors.push({row:first.row,message:`Grade "${first.fields.grade_code}" is not active in the selected company.`});
      if(Boolean(gradeCode)===Boolean(employmentType)){
        errors.push({row:first.row,message:"Choose either a grade code or an employment type, not both."});
      }
      if(employmentType&&!["full_time","part_time","contractor","intern"].includes(employmentType)){
        errors.push({row:first.row,message:`Employment type "${employmentType}" is not supported.`});
      }
      if(employmentType&&!await this.employmentTypeTargetReady(client)){
        errors.push({row:first.row,message:"Employee-type salary templates need the approved Payroll setup migration."});
      }
      if(existing.has(code))errors.push({row:first.row,message:`Template code "${code}" already exists in this company; imports never overwrite existing templates.`});

      const lineRows:typeof sourceRows=[];
      for(const item of sourceRows){
        const hasLineData=[
          item.fields.component_code,item.fields.display_order,item.fields.calculation_method,
          item.fields.fixed_monthly_amount,item.fields.percent_of_ctc,item.fields.formula,
        ].some(value=>value.trim()!=="");
        if(hasLineData)lineRows.push(item);
      }
      const lineInputs:StructureLineInput[]=[];
      const lineSourceRows:number[]=[];
      const seenComponents=new Set<string>();
      for(const item of lineRows){
        const componentId=components.get(item.fields.component_code.trim().toLowerCase());
        if(!componentId){
          errors.push({row:item.row,message:`Pay component "${item.fields.component_code}" is not active in this workspace.`});
          continue;
        }
        if(seenComponents.has(componentId)){
          errors.push({row:item.row,message:`Pay component "${item.fields.component_code}" appears more than once in this template.`});
          continue;
        }
        seenComponents.add(componentId);
        const orderText=item.fields.display_order.trim();
        const order=Number(orderText);
        if(!/^[1-9]\d*$/.test(orderText)||order>60){
          errors.push({row:item.row,message:"Component order must be a whole number from 1 to 60."});
          continue;
        }
        lineInputs.push({
          pay_component_id:componentId,display_order:order,
          calculation_method:item.fields.calculation_method.trim() as StructureLineInput["calculation_method"],
          fixed_monthly_amount:item.fields.fixed_monthly_amount.trim()||null,
          percent_of_ctc:item.fields.percent_of_ctc.trim()||null,
          formula:item.fields.formula.trim()||null,
        });
        lineSourceRows.push(item.row);
      }
      const orderedLines=lineInputs.map((line,index)=>({line,row:lineSourceRows[index]!}))
        .sort((a,b)=>a.line.display_order-b.line.display_order);
      const inputCandidate={
        company_id:input.company_id,grade_id:gradeId,employment_type:employmentType,
        code,name:first.fields.template_name.trim(),description:first.fields.description.trim()||null,
        currency_code:first.fields.currency_code.trim().toUpperCase(),
        status:first.fields.status.trim(),effective_from:first.fields.effective_from.trim()||null,
        effective_to:first.fields.effective_to.trim()||null,lines:orderedLines.map(item=>item.line),
      };
      const validated=salaryStructureCreateSchema.safeParse(inputCandidate);
      if(!validated.success){
        for(const issue of validated.error.issues){
          const lineIndex=issue.path[0]==="lines"&&typeof issue.path[1]==="number"?issue.path[1]:undefined;
          errors.push({
            row:lineIndex!==undefined?orderedLines[lineIndex]?.row??first.row:first.row,
            message:issue.message,
          });
        }
        continue;
      }
      for(const field of ["effective_from","effective_to"] as const){
        if(!validDate(validated.data[field])){
          errors.push({row:first.row,message:`${field.replaceAll("_"," ")} is not a valid calendar date.`});
        }
      }
      if(!validDate(validated.data.effective_from)||!validDate(validated.data.effective_to))continue;
      if(orderedLines.length){
        const actualOrders=orderedLines.map(item=>item.line.display_order);
        if(actualOrders.some((value,index)=>value!==index+1)){
          errors.push({row:orderedLines.find((item,index)=>item.line.display_order!==index+1)?.row??first.row,
            message:"Component orders must be unique and consecutive starting at 1."});
          continue;
        }
      }
      try{
        const resolvedLines=await this.resolveLines(client,tenantId,validated.data.lines);
        this.assertActiveLines(validated.data.status,resolvedLines);
        await this.assertNoDateOverlap(client,tenantId,validated.data);
        structures.push({input:validated.data,lines:resolvedLines,sourceRows:rowNumbers});
      }catch(error){
        errors.push({row:first.row,message:error instanceof Error?error.message:"Check this template and its component formulas."});
      }
    }

    for(let left=0;left<structures.length;left++){
      const first=structures[left]!;
      if(first.input.status!=="active")continue;
      for(let right=left+1;right<structures.length;right++){
        const second=structures[right]!;
        if(second.input.status!=="active"||first.input.grade_id!==second.input.grade_id||
           first.input.employment_type!==second.input.employment_type)continue;
        const startsBeforeSecondEnds=second.input.effective_to===null||first.input.effective_from===null||
          second.input.effective_to>=first.input.effective_from;
        const secondStartsBeforeFirstEnds=first.input.effective_to===null||second.input.effective_from===null||
          first.input.effective_to>=second.input.effective_from;
        if(startsBeforeSecondEnds&&secondStartsBeforeFirstEnds){
          errors.push({row:first.sourceRows[0]!,message:`Active templates "${first.input.code}" and "${second.input.code}" have overlapping effective dates for this target.`});
          errors.push({row:second.sourceRows[0]!,message:`Active templates "${first.input.code}" and "${second.input.code}" have overlapping effective dates for this target.`});
        }
      }
    }
    return {structures,errors};
  }

  private async assertCompanyAndGrade(
    client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>},
    tenantId:string,companyId:string,gradeId:string|null,
  ){
    const company=await client.query(
      `SELECT 1 FROM core_legal_entities WHERE tenant_id=$1 AND id=$2 AND status='active'
       AND (effective_from IS NULL OR effective_from<=CURRENT_DATE)
       AND (effective_to IS NULL OR effective_to>=CURRENT_DATE)`,
      [tenantId,companyId],
    );
    if(!company.rowCount)throw new ConflictException("Choose an active legal entity.");
    if(gradeId){
      const grade=await client.query(
        `SELECT 1 FROM core_grades WHERE tenant_id=$1 AND company_id=$2 AND id=$3 AND status='active'
         AND (effective_from IS NULL OR effective_from<=CURRENT_DATE)
         AND (effective_to IS NULL OR effective_to>=CURRENT_DATE)`,
        [tenantId,companyId,gradeId],
      );
      if(!grade.rowCount)throw new ConflictException("Choose an active grade in this company.");
    }
  }

  private async employmentTypeTargetReady(
    client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>},
  ){
    const result=await client.query(
      `SELECT EXISTS(SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='core_salary_structures'
         AND column_name='employment_type') AS ready`,
    );
    return result.rows[0]?.ready===true;
  }

  private async assertNoDateOverlap(
    client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>},
    tenantId:string,input:SalaryStructureCreate,excludeId?:string,
  ){
    if(input.status!=="active")return;
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
      [`${tenantId}:${input.company_id}:${input.grade_id??`employment:${input.employment_type}`}`],
    );
    const conflict=await client.query(
      `SELECT id FROM core_salary_structures
       WHERE tenant_id=$1 AND company_id=$2
         AND grade_id IS NOT DISTINCT FROM $3::uuid
         AND NULLIF(to_jsonb(core_salary_structures)->>'employment_type','') IS NOT DISTINCT FROM $4::text
         AND status='active' AND id IS DISTINCT FROM $5::uuid
         AND (effective_to IS NULL OR $6::date IS NULL OR effective_to >= $6::date)
         AND ($7::date IS NULL OR effective_from IS NULL OR effective_from <= $7::date)
       LIMIT 1`,
      [tenantId,input.company_id,input.grade_id,input.employment_type,excludeId??null,input.effective_from,input.effective_to],
    );
    if(conflict.rowCount)throw new ConflictException("An active salary structure already covers part of this target's effective period.");
  }

  private async resolveLines(
    client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>},
    tenantId:string,input:StructureLineInput[],
    previouslySelectedComponents:string[]=[],
  ){
    const ids=input.map(line=>line.pay_component_id);
    if(new Set(ids).size!==ids.length)throw new BadRequestException("Each pay component can appear only once in a salary structure.");
    if(input.some((line,index)=>line.display_order!==index+1))
      throw new BadRequestException("Component lines must have a unique consecutive order.");
    if(!ids.length)return [] as Array<SalaryCalculationLine&{pay_component_id:string;display_order:number;fixed_monthly_amount:string|null;percent_of_ctc:string|null;formula:string|null}>;
    const result=await client.query(
      `SELECT id,code,name,name_on_payslip,component_type,rounding_rule,prorate_by_paid_days FROM core_pay_components
       WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND archived_at IS NULL
         AND (is_active=true OR id=ANY($3::uuid[]))`,
      [tenantId,ids,previouslySelectedComponents],
    );
    if(result.rows.length!==ids.length)throw new ConflictException("Choose active pay components from this workspace.");
    const components=new Map(result.rows.map(row=>[String(row.id),row]));
    const lines=input.map((line,index)=>{
      const component=components.get(line.pay_component_id)!;
      return {
        pay_component_id:line.pay_component_id,
        component_code:String(component.code),
        component_name:String(component.name_on_payslip||component.name),
        component_type:String(component.component_type) as SalaryCalculationLine["component_type"],
        rounding_rule:component.rounding_rule as SalaryCalculationLine["rounding_rule"],
        prorate_by_paid_days:component.prorate_by_paid_days as boolean|null,
        display_order:index+1,
        calculation_method:line.calculation_method,
        fixed_monthly_amount:line.calculation_method==="fixed_monthly"?line.fixed_monthly_amount??null:null,
        percent_of_ctc:line.calculation_method==="percent_of_ctc"?line.percent_of_ctc??null:null,
        formula:line.calculation_method==="formula"?line.formula??null:null,
      };
    });
    try{validateSalaryStructureFormulas(lines);}
    catch(error){throw new BadRequestException(error instanceof Error?error.message:"Check the salary component formulas.");}
    return lines;
  }

  private assertActiveLines(status:string,lines:SalaryCalculationLine[]){
    if(status==="active"&&!lines.length)throw new ConflictException("Add at least one component before activating a salary structure.");
  }

  private async replaceLines(
    client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>},
    tenantId:string,companyId:string,structureId:string,
    lines:Array<SalaryCalculationLine&{pay_component_id:string;display_order:number;fixed_monthly_amount:string|null;percent_of_ctc:string|null;formula:string|null}>,
  ){
    await client.query("DELETE FROM core_salary_structure_lines WHERE tenant_id=$1 AND salary_structure_id=$2",[tenantId,structureId]);
    for(const line of lines){
      await client.query(
        `INSERT INTO core_salary_structure_lines
          (tenant_id,company_id,salary_structure_id,pay_component_id,display_order,calculation_method,
           fixed_monthly_amount,percent_of_ctc,formula)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [tenantId,companyId,structureId,line.pay_component_id,line.display_order,line.calculation_method,
          line.fixed_monthly_amount,line.percent_of_ctc,line.formula],
      );
    }
  }

  private async load(
    client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>},
    tenantId:string,id:string,
  ){
    const result=await client.query(
      `SELECT s.id,s.company_id,s.grade_id,NULLIF(to_jsonb(s)->>'employment_type','') AS employment_type,
              s.code,s.name,s.description,s.currency_code,s.status,
              s.effective_from::text AS effective_from,s.effective_to::text AS effective_to,s.created_at,s.updated_at,
              c.code AS company_code,COALESCE(c.trade_name,c.legal_name,c.code) AS company_name,
              g.code AS grade_code,g.name AS grade_name
       FROM core_salary_structures s
       JOIN core_legal_entities c ON c.tenant_id=s.tenant_id AND c.id=s.company_id
       LEFT JOIN core_grades g ON g.tenant_id=s.tenant_id AND g.company_id=s.company_id AND g.id=s.grade_id
       WHERE s.tenant_id=$1 AND s.id=$2`,
      [tenantId,id],
    );
    if(!result.rows[0])throw new NotFoundException("Salary structure not found.");
    const lineResult=await client.query(
      `SELECT l.id,l.pay_component_id,l.display_order,l.calculation_method,l.fixed_monthly_amount,
              l.percent_of_ctc,l.formula,c.code AS component_code,
              COALESCE(c.name_on_payslip,c.name) AS component_name,
              c.component_type,c.archived_at
       FROM core_salary_structure_lines l
       JOIN core_pay_components c ON c.tenant_id=l.tenant_id AND c.id=l.pay_component_id
       WHERE l.tenant_id=$1 AND l.salary_structure_id=$2
       ORDER BY l.display_order,l.id`,
      [tenantId,id],
    );
    return Object.assign({},result.rows[0],{lines:lineResult.rows}) as Record<string,unknown>&{lines:Record<string,unknown>[]};
  }

  private async writeAudit(
    client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>},
    user:CoreUser,tenantId:string,id:string,action:string,before:unknown,after:unknown,
  ){
    const fields=["company_id","grade_id","employment_type","code","name","description","currency_code","status","effective_from","effective_to","lines"];
    const beforeRow=(before??{}) as Record<string,unknown>;
    const afterRow=after as Record<string,unknown>;
    const changedFields=fields.filter(field=>before
      ?JSON.stringify(beforeRow[field])!==JSON.stringify(afterRow[field])
      :afterRow[field]!==null&&afterRow[field]!==undefined);
    await client.query(
      `INSERT INTO core_master_audit
        (tenant_id,master_key,record_id,actor_user_id,action,before_value,after_value,changed_fields)
       VALUES($1,'salary-structures',$2,$3,$4,$5::jsonb,$6::jsonb,$7::text[])`,
      [tenantId,id,user.id,action,before?JSON.stringify(before):null,JSON.stringify(after),changedFields],
    );
  }
}
