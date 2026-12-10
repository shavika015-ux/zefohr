import assert from "node:assert/strict";
import test from "node:test";
import {ForbiddenException} from "@nestjs/common";
import type {TenantDbService} from "../../database/tenant-db.service.js";
import type {CoreUser} from "../core/core.service.js";
import {SalaryStructuresService} from "./salary-structures.service.js";
import {salaryStructureCreateSchema} from "./payroll.schema.js";
import {encodeCsvRow,parseSalaryStructureCsv,salaryStructureCsvHeaders} from "./salary-structure-csv.js";
import {decryptEmployeeAnnualCtc} from "./payroll-crypto.js";

const tenantId="10000000-0000-4000-8000-000000000001";
const companyId="20000000-0000-4000-8000-000000000001";
const gradeId="30000000-0000-4000-8000-000000000001";
const structureId="40000000-0000-4000-8000-000000000001";
const payGroupId="50000000-0000-4000-8000-000000000001";
const owner:CoreUser={id:"owner-one",tenantId,role:"owner",email:"owner@example.com",fullName:"Workspace Owner"};

function serviceFor(query:(sql:string,params:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>){
  let inTransaction=false;
  const tenantDb={
    withTenantTransaction:async(work:(client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>})=>Promise<unknown>)=>{
      inTransaction=true;
      try{return await work({query:(sql,params=[])=>query(sql,params)});}
      finally{inTransaction=false;}
    },
  } as unknown as TenantDbService;
  return {service:new SalaryStructuresService(tenantDb),isInTransaction:()=>inTransaction};
}

test("salary structure writes and their audit record share one tenant transaction",async()=>{
  const statements:string[]=[];
  let auditWrittenInTransaction=false;
  const {service,isInTransaction}=serviceFor(async(sql,params)=>{
    statements.push(sql);
    if(sql.includes("SELECT 1 FROM core_legal_entities"))return {rows:[{ok:1}],rowCount:1};
    if(sql.includes("SELECT 1 FROM core_grades"))return {rows:[{ok:1}],rowCount:1};
    if(sql.includes("INSERT INTO core_salary_structures"))return {rows:[{id:structureId}],rowCount:1};
    if(sql.includes("SELECT s.id,s.company_id,s.grade_id"))return {rows:[{
      id:structureId,company_id:companyId,grade_id:gradeId,code:"g5_standard",name:"G5 Standard",
      description:null,currency_code:"INR",status:"draft",effective_from:null,effective_to:null,
      company_code:"ACME",company_name:"Acme",grade_code:"G5",grade_name:"G5",
    }],rowCount:1};
    if(sql.includes("INSERT INTO core_master_audit")){
      auditWrittenInTransaction=isInTransaction();
      return {rows:[],rowCount:1};
    }
    return {rows:[],rowCount:1};
  });
  const input=salaryStructureCreateSchema.parse({
    company_id:companyId,grade_id:gradeId,code:"g5_standard",name:"G5 Standard",
    description:null,currency_code:"INR",status:"draft",effective_from:null,effective_to:null,lines:[],
  });
  const result=await service.create(owner,input);
  assert.equal(result.id,structureId);
  assert.equal(auditWrittenInTransaction,true);
  assert.ok(statements.some(sql=>sql.includes("INSERT INTO core_master_audit")));
  assert.ok(statements.indexOf(statements.find(sql=>sql.includes("INSERT INTO core_salary_structures"))!)<
    statements.indexOf(statements.find(sql=>sql.includes("INSERT INTO core_master_audit"))!));
});

test("employee-type templates use the target column and keep audit in the tenant transaction",async()=>{
  let insertParameters:unknown[]=[];
  let audited=false;
  const {service,isInTransaction}=serviceFor(async(sql,params=[])=>{
    if(sql.includes("SELECT 1 FROM core_legal_entities"))return {rows:[{ok:1}],rowCount:1};
    if(sql.includes("AS ready"))return {rows:[{ready:true}],rowCount:1};
    if(sql.includes("INSERT INTO core_salary_structures")){
      insertParameters=params;
      return {rows:[{id:structureId}],rowCount:1};
    }
    if(sql.includes("SELECT s.id,s.company_id,s.grade_id"))return {rows:[{
      id:structureId,company_id:companyId,grade_id:null,employment_type:"full_time",
      code:"full_time_default",name:"Full-time template",description:null,currency_code:"INR",
      status:"draft",effective_from:null,effective_to:null,company_code:"ACME",company_name:"Acme",
      grade_code:null,grade_name:null,
    }],rowCount:1};
    if(sql.includes("INSERT INTO core_master_audit")){
      audited=isInTransaction();
      return {rows:[],rowCount:1};
    }
    return {rows:[],rowCount:0};
  });
  const input=salaryStructureCreateSchema.parse({
    company_id:companyId,grade_id:null,employment_type:"full_time",code:"full_time_default",
    name:"Full-time template",description:null,currency_code:"INR",status:"draft",
    effective_from:null,effective_to:null,lines:[],
  });
  const result=await service.create(owner,input);
  assert.equal(result.employment_type,"full_time");
  assert.ok(insertParameters.includes("full_time"));
  assert.equal(audited,true);
});

test("employee pay structure assignment updates only columns present on core_employees",async()=>{
  const statements:string[]=[];
  let updateParams:unknown[]=[];
  let audited=false;
  const {service,isInTransaction}=serviceFor(async(sql,params=[])=>{
    statements.push(sql);
    if(sql.includes("SELECT e.id,e.company_id,e.pay_group_id,e.salary_structure_id"))
      return {rows:[{
        id:structureId,company_id:companyId,pay_group_id:null,salary_structure_id:null,
        employment_type:"full_time",employee_grade_id:gradeId,
      }],rowCount:1};
    if(sql.includes("FROM core_pay_groups"))return {rows:[{id:payGroupId}],rowCount:1};
    if(sql.includes("FROM core_salary_structures")&&sql.includes("SELECT grade_id"))
      return {rows:[{grade_id:gradeId,employment_type:null}],rowCount:1};
    if(sql.includes("UPDATE core_employees SET pay_group_id=")){
      updateParams=params;
      assert.equal(isInTransaction(),true);
      return {rows:[],rowCount:1};
    }
    if(sql.includes("INSERT INTO core_master_audit")){
      audited=isInTransaction();
      return {rows:[],rowCount:1};
    }
    return {rows:[],rowCount:1};
  });

  const result=await service.updateEmployeePayStructure(owner,structureId,{
    pay_group_id:payGroupId,salary_structure_id:structureId,
  });

  const update=statements.find(sql=>sql.includes("UPDATE core_employees SET pay_group_id="))!;
  assert.ok(update);
  assert.doesNotMatch(update,/updated_by/);
  assert.deepEqual(updateParams,[tenantId,structureId,payGroupId,structureId]);
  assert.deepEqual(result,{pay_group_id:payGroupId,salary_structure_id:structureId});
  assert.equal(audited,true);
});

test("employee CTC is encrypted and audit history stores only whether it is configured",async()=>{
  const original=process.env.HRMS_DATA_ENCRYPTION_KEY;
  process.env.HRMS_DATA_ENCRYPTION_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const statements:string[]=[];
  const encryptedRows:Array<{ciphertext:Buffer;nonce:Buffer;authentication_tag:Buffer;key_id:string}>=[];
  let auditParams:unknown[]=[];
  const {service}=serviceFor(async(sql,params=[])=>{
    statements.push(sql);
    if(sql.includes("SELECT e.id,e.company_id,e.pay_group_id,e.salary_structure_id")){
      return {rows:[{
        id:structureId,company_id:companyId,pay_group_id:null,salary_structure_id:null,
        employment_type:"full_time",employee_grade_id:gradeId,
      }],rowCount:1};
    }
    if(sql.includes("to_regclass('public.core_employee_pay_ctc')"))return {rows:[{ready:true}],rowCount:1};
    if(sql.includes("FROM core_employee_pay_ctc"))return {rows:[],rowCount:0};
    if(sql.includes("INSERT INTO core_employee_pay_ctc")){
      encryptedRows.push({
        ciphertext:params[2] as Buffer,nonce:params[3] as Buffer,
        authentication_tag:params[4] as Buffer,key_id:String(params[5]),
      });
      return {rows:[],rowCount:1};
    }
    if(sql.includes("INSERT INTO core_master_audit")){auditParams=params;return {rows:[],rowCount:1};}
    return {rows:[],rowCount:1};
  });
  try{
    const result=await service.updateEmployeePayStructure(owner,structureId,{
      pay_group_id:null,salary_structure_id:null,annual_ctc:"600000.00",
    });
    assert.deepEqual(result,{pay_group_id:null,salary_structure_id:null});
    const encryptedRow=encryptedRows[0];
    assert.ok(encryptedRow);
    assert.equal(encryptedRow.ciphertext.toString("utf8").includes("600000"),false);
    assert.equal(decryptEmployeeAnnualCtc(tenantId,structureId,{
      ciphertext:encryptedRow.ciphertext,nonce:encryptedRow.nonce,
      tag:encryptedRow.authentication_tag,key_id:encryptedRow.key_id,
    }),"600000.00");
    assert.deepEqual(auditParams[3],["annual_ctc"]);
    assert.equal(String(auditParams[4]).includes("600000"),false);
    assert.equal(String(auditParams[5]).includes("600000"),false);
    assert.equal(statements.some(sql=>sql.includes("UPDATE core_employees SET pay_group_id=")),false);
  }finally{
    if(original===undefined)delete process.env.HRMS_DATA_ENCRYPTION_KEY;
    else process.env.HRMS_DATA_ENCRYPTION_KEY=original;
  }
});

test("salary structure service rejects non-payroll roles before querying tenant data",()=>{
  let queried=false;
  const {service}=serviceFor(async()=>{
    queried=true;
    return {rows:[],rowCount:0};
  });
  assert.throws(()=>service.list({...owner,role:"manager"}),ForbiddenException);
  assert.equal(queried,false);
});

test("salary structure action overrides can explicitly deny a payroll administrator",async()=>{
  const {service}=serviceFor(async(sql)=>{
    if(sql.includes("core_master_action_permissions"))return {rows:[{allowed:false}],rowCount:1};
    throw new Error("No query should follow a denied permission.");
  });
  await assert.rejects(()=>service.list(owner),ForbiddenException);
});

function salaryCsv(){
  const values=[
    "ACME","G5","","g5_imported","G5 Imported","","INR","draft","","","","","","","","",
  ];
  return `${encodeCsvRow(salaryStructureCsvHeaders)}\r\n${encodeCsvRow(values)}`;
}

test("salary CSV import creates and audits the validated template in its tenant transaction",async()=>{
  const statements:string[]=[];
  let auditAction="";
  const {service,isInTransaction}=serviceFor(async(sql,params)=>{
    statements.push(sql);
    if(sql.includes("core_master_action_permissions"))return {rows:[{allowed:true}],rowCount:1};
    if(sql.includes("SELECT 1 FROM core_legal_entities"))return {rows:[{ok:1}],rowCount:1};
    if(sql.includes("SELECT code FROM core_legal_entities"))return {rows:[{code:"ACME"}],rowCount:1};
    if(sql.includes("SELECT id,code FROM core_grades"))return {rows:[{id:gradeId,code:"G5"}],rowCount:1};
    if(sql.includes("SELECT id,code FROM core_pay_components"))return {rows:[],rowCount:0};
    if(sql.includes("SELECT code FROM core_salary_structures"))return {rows:[],rowCount:0};
    if(sql.includes("INSERT INTO core_salary_structures"))return {rows:[{id:structureId}],rowCount:1};
    if(sql.includes("SELECT s.id,s.company_id,s.grade_id"))return {rows:[{
      id:structureId,company_id:companyId,grade_id:gradeId,code:"g5_imported",name:"G5 Imported",
      description:null,currency_code:"INR",status:"draft",effective_from:null,effective_to:null,
      company_code:"ACME",company_name:"Acme",grade_code:"G5",grade_name:"G5",
    }],rowCount:1};
    if(sql.includes("SELECT l.id,l.pay_component_id"))return {rows:[],rowCount:0};
    if(sql.includes("INSERT INTO core_master_audit")){
      assert.equal(isInTransaction(),true);
      auditAction=String(params?.[3]??"");
      return {rows:[],rowCount:1};
    }
    return {rows:[],rowCount:1};
  });
  const result=await service.commitImport(owner,{company_id:companyId,csv:salaryCsv()});
  assert.equal(result.items.length,1);
  assert.equal(auditAction,"imported");
  assert.equal(statements.filter(sql=>sql.includes("INSERT INTO core_salary_structures")).length,1);
});

test("salary CSV export is company-scoped and preserves ordered component formulas",async()=>{
  const queries:Array<{sql:string;params:unknown[]}>=[];
  const {service}=serviceFor(async(sql,params)=>{
    queries.push({sql,params});
    if(sql.includes("core_master_action_permissions"))return {rows:[{allowed:true}],rowCount:1};
    if(sql.includes("SELECT code FROM core_legal_entities"))return {rows:[{code:"ACME"}],rowCount:1};
    if(sql.includes("FROM core_salary_structures s")&&sql.includes("LEFT JOIN core_salary_structure_lines"))
      return {rows:[{
        company_code:"ACME",grade_code:"G5",template_code:"g5_csv",template_name:"G5 CSV",
        description:"=SUM(A1)",currency_code:"INR",status:"draft",effective_from:null,effective_to:null,
        component_code:"basic",display_order:1,calculation_method:"fixed_monthly",
        fixed_monthly_amount:"25000.00",percent_of_ctc:null,formula:null,
      }],rowCount:1};
    return {rows:[],rowCount:0};
  });
  const result=await service.exportCsv(owner,companyId);
  const parsed=parseSalaryStructureCsv(result.csv);
  assert.equal(result.filename,"salary-structures-acme.csv");
  assert.equal(queries.find(item=>item.sql.includes("FROM core_salary_structures s"))?.params[1],companyId);
  assert.deepEqual(parsed.errors,[]);
  assert.equal(parsed.rows[1]!.values[5],"'=SUM(A1)");
  assert.equal(parsed.rows[1]!.values[10],"basic");
  assert.equal(parsed.rows[1]!.values[11],"1");
  assert.equal(parsed.rows[1]!.values[15],"");
});

test("salary CSV import preview reports duplicate codes without writing",async()=>{
  const statements:string[]=[];
  const {service}=serviceFor(async(sql)=>{
    statements.push(sql);
    if(sql.includes("core_master_action_permissions"))return {rows:[{allowed:true}],rowCount:1};
    if(sql.includes("SELECT 1 FROM core_legal_entities"))return {rows:[{ok:1}],rowCount:1};
    if(sql.includes("SELECT code FROM core_legal_entities"))return {rows:[{code:"ACME"}],rowCount:1};
    if(sql.includes("SELECT id,code FROM core_grades"))return {rows:[{id:gradeId,code:"G5"}],rowCount:1};
    if(sql.includes("SELECT id,code FROM core_pay_components"))return {rows:[],rowCount:0};
    if(sql.includes("SELECT code FROM core_salary_structures"))return {rows:[{code:"g5_imported"}],rowCount:1};
    return {rows:[],rowCount:0};
  });
  const result=await service.previewImport(owner,{company_id:companyId,csv:salaryCsv()});
  assert.equal(result.valid,false);
  assert.deepEqual(result.errors,[{
    row:2,message:'Template code "g5_imported" already exists in this company; imports never overwrite existing templates.',
  }]);
  assert.equal(statements.some(sql=>sql.includes("INSERT INTO core_salary_structures")),false);
});

test("a single invalid CSV row prevents every template in the batch from being written",async()=>{
  const statements:string[]=[];
  const validValues=["ACME","G5","","valid_template","Valid Template","","INR","draft","","","","","","","",""];
  const invalidValues=["ACME","NOT_A_GRADE","","invalid_template","Invalid Template","","INR","draft","","","","","","","",""];
  const csv=[
    encodeCsvRow(salaryStructureCsvHeaders),encodeCsvRow(validValues),encodeCsvRow(invalidValues),
  ].join("\r\n");
  const {service}=serviceFor(async(sql)=>{
    statements.push(sql);
    if(sql.includes("core_master_action_permissions"))return {rows:[{allowed:true}],rowCount:1};
    if(sql.includes("SELECT 1 FROM core_legal_entities"))return {rows:[{ok:1}],rowCount:1};
    if(sql.includes("SELECT code FROM core_legal_entities"))return {rows:[{code:"ACME"}],rowCount:1};
    if(sql.includes("SELECT id,code FROM core_grades"))return {rows:[{id:gradeId,code:"G5"}],rowCount:1};
    if(sql.includes("SELECT id,code FROM core_pay_components"))return {rows:[],rowCount:0};
    if(sql.includes("SELECT code FROM core_salary_structures"))return {rows:[],rowCount:0};
    return {rows:[],rowCount:0};
  });
  await assert.rejects(
    ()=>service.commitImport(owner,{company_id:companyId,csv}),
    /did not pass validation/,
  );
  assert.equal(statements.some(sql=>sql.includes("INSERT INTO core_salary_structures")),false);
});
