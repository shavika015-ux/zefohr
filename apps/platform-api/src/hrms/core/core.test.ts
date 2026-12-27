import assert from "node:assert/strict";
import test from "node:test";
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import type { PlatformDatabase } from "../../database/platform-database.js";
import type { TenantDbService } from "../../database/tenant-db.service.js";
import { CoreService } from "./core.service.js";
import {
  departmentCreateSchema,
  departmentUpdateSchema,
  designationCreateSchema,
  employeeCreateSchema,
  employeeHistoryCreateSchema,
  employeeListSchema,
  listSchema,
  locationCreateSchema,
  masterListSchema,
  onboardingTaskCreateSchema,
  onboardingTaskStatusSchema,
  onboardingTaskUpdateSchema,
  offboardingCaseCreateSchema,
  offboardingCaseListSchema,
  offboardingTaskCreateSchema,
  offboardingTaskUpdateSchema,
} from "./core.schema.js";
import { validateEmployeeDocumentUpload } from "./employee-document-validation.js";
import { documentTypeSchema } from "./document-type.schema.js";
import { masterDefinition } from "../master-registry.js";
import { decryptEmployeeIdentifiers, encryptEmployeeIdentifiers } from "./employee-sensitive-crypto.js";

const owner={id:"owner-one",tenantId:"10000000-0000-4000-8000-000000000001",role:"owner",fullName:"Owner"};
const client={
  query:async (sql:string,params:unknown[]=[])=>{
    assert.match(sql,/tenant_id=\$1|tenant_id,|tenant_id=e\./);
    assert.equal(params[0],owner.tenantId);
    return {rows:[],rowCount:0};
  },
};
const db = ({
  withTenantTransaction:async (work:(value:unknown)=>Promise<unknown>)=>work(client),
}) as unknown as TenantDbService;

test("employee profile contract validates dates, identifiers and optional contact data",()=>{
  const base={employee_code:"E-42",full_name:"Employee",employment_type:"full_time",work_email:"employee@example.com"};
  assert.equal(employeeCreateSchema.safeParse({...base,pan:"abcde1234f",aadhaar:"123456789012",current_country_code:"in"}).success,true);
  assert.equal(employeeCreateSchema.safeParse({...base,work_email:""}).success,false);
  assert.equal(employeeCreateSchema.safeParse({...base,work_email:null}).success,false);
  for(const fields of [{pan:"bad"},{aadhaar:"123"},{personal_email:"bad"},{current_country_code:"IND"},{date_of_birth:"2099-01-01"},{hire_date:"2026-06-01",confirmation_date:"2026-05-01"},{date_of_birth:"2025-02-30"}]){
    assert.equal(employeeCreateSchema.safeParse({...base,...fields}).success,false);
  }
});

test("workspace dashboard aggregates are tenant-scoped and contain only display-safe employee fields",async()=>{
  const queries:Array<{sql:string;params:unknown[]}>=[];
  const tenantDb={withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
    query:async(sql:string,params:unknown[]=[]):Promise<{rows:Record<string,unknown>[];rowCount:number}>=>{
      queries.push({sql,params});
      if(sql.includes("generate_series"))return {rows:[{month:"2026-01",hires:2}],rowCount:1};
      if(sql.includes("COALESCE(d.name,'Unassigned')"))return {rows:[{name:"People",employee_count:3}],rowCount:1};
      if(sql.includes("array_agg(e.employee_code"))return {rows:[{count:2,employee_codes:["E-2","E-3"]}],rowCount:1};
      if(sql.includes("ORDER BY e.created_at DESC"))return {rows:[{
        id:"20000000-0000-4000-8000-000000000001",employee_code:"E-1",
        full_name:"A Person",job_title:"HR Partner",hire_date:"2026-01-01",
        created_at:"2026-01-01T00:00:00.000Z",department_name:"People",
      }],rowCount:1};
      return {rows:[{employees:3,active_employees:3,new_hires_this_month:1,departments:1}],rowCount:1};
    },
  })} as unknown as TenantDbService;
  const result=await new CoreService(tenantDb,{} as PlatformDatabase).dashboardOverview(owner);
  assert.equal(queries.length,5);
  assert.ok(queries.every(({sql,params})=>sql.includes("tenant_id=$1")&&params[0]===owner.tenantId));
  assert.equal(queries.some(({sql})=>sql.includes("work_email")),false);
  assert.equal((result as {summary:{active_employees:number}}).summary.active_employees,3);
  assert.equal((result as {monthly_hires:{month:string}[]}).monthly_hires[0].month,"2026-01");
  assert.equal((result as {recent_employees:{full_name:string}[]}).recent_employees[0].full_name,"A Person");
  assert.deepEqual((result as {missing_joining:{count:number;employee_codes:string[]}}).missing_joining,{
    count:2,employee_codes:["E-2","E-3"],
  });
  const missingJoiningQuery=queries.find(({sql})=>sql.includes("array_agg(e.employee_code"));
  assert.ok(missingJoiningQuery?.sql.includes("e.status IN ('active','on_leave')"));
  assert.ok(missingJoiningQuery?.sql.includes("e.hire_date IS NULL"));
});

test("employee accounts cannot access the workspace dashboard aggregates",()=>{
  assert.throws(()=>new CoreService(db,{} as PlatformDatabase).dashboardOverview({...owner,role:"employee"}),ForbiddenException);
});

test("onboarding dashboard summary returns tenant-scoped counts without employee details",async()=>{
  const queries:Array<{sql:string;params:unknown[]}>=[];
  const tenantDb={withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
    query:async(sql:string,params:unknown[]=[]):Promise<{rows:Record<string,unknown>[];rowCount:number}>=>{
      queries.push({sql,params});
      return {rows:[{total_tasks:12,completed:7,in_progress:3,not_started:2,overdue:1}],rowCount:1};
    },
  })} as unknown as TenantDbService;
  const result=await new CoreService(tenantDb,{} as PlatformDatabase).onboardingDashboardSummary(owner);
  assert.equal(queries.length,1);
  assert.match(queries[0]!.sql,/FROM core_onboarding_tasks\s+WHERE tenant_id=\$1/);
  assert.deepEqual(queries[0]!.params,[owner.tenantId]);
  assert.doesNotMatch(queries[0]!.sql,/full_name|employee_code|description/);
  assert.deepEqual(result,{total_tasks:12,completed:7,in_progress:3,not_started:2,overdue:1});
});

test("employee accounts cannot access onboarding dashboard summary",()=>{
  assert.throws(()=>new CoreService(db,{} as PlatformDatabase).onboardingDashboardSummary({...owner,role:"employee"}),ForbiddenException);
});

test("profile history resolves author names from the tenant-scoped control plane, not a tenant-table join",async()=>{
  const authorId="30000000-0000-4000-8000-000000000001";
  const employeeId="20000000-0000-4000-8000-000000000001";
  const tenantDb={withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
    query:async(sql:string)=>{
      assert.equal(sql.includes("JOIN users"),false);
      return sql.includes("core_employment_history")
        ?{rows:[{id:"history",created_by:authorId}],rowCount:1}
        :{rows:[{id:employeeId}],rowCount:1};
    },
  })} as unknown as TenantDbService;
  const parent={query:async(sql:string,params:unknown[])=>{
    assert.match(sql,/FROM users WHERE tenant_id=\$1/);
    assert.deepEqual(params,[owner.tenantId,[authorId]]);
    return {rows:[{id:authorId,full_name:"Authorized HR"}]};
  }} as unknown as PlatformDatabase;
  const result=await new CoreService(tenantDb,parent).employeeProfile(owner,employeeId);
  assert.equal(result.history[0].created_by_name,"Authorized HR");
});

test("employee creation encrypts identifiers without copying them into history or audit",async()=>{
  const previous=process.env.HRMS_DATA_ENCRYPTION_KEY;
  process.env.HRMS_DATA_ENCRYPTION_KEY="11".repeat(32);
  try {
    const queries:Array<{sql:string;params:unknown[]}>=[];
    let record:Record<string,unknown>={};
    const tenantDb={withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string,params:unknown[]=[])=>{
        queries.push({sql,params});
        if(sql.includes("INSERT INTO core_employees(")){
          const columns=["tenant_id","id",...sql.match(/core_employees\(tenant_id,id,([^)]*)\)/)![1].split(",")];
          record=Object.fromEntries(columns.map((column,index)=>[column,params[index]]));
          return {rows:[{id:record.id,employee_code:record.employee_code,government_ids_saved:true}],rowCount:1};
        }
        return {rows:[],rowCount:1};
      },
    })} as unknown as TenantDbService;
    const audits:unknown[][]=[];
    const parent={query:async(_sql:string,params:unknown[])=>{audits.push(params);return {rows:[]};}} as unknown as PlatformDatabase;
    let provisionedLogin:{email:string;role:"employee";status:"pending";has_password:false;setup_invitation_sent:false}|null=null;
    const logins={
      createPendingEmployeeLogin:async(_actor:unknown,employee:{full_name:string;work_email:string})=>{
        provisionedLogin={email:employee.work_email,role:"employee" as const,status:"pending" as const,has_password:false as const,setup_invitation_sent:false as const};
        return provisionedLogin;
      },
    } as never;
    const result=await new CoreService(tenantDb,parent,undefined,logins).createEmployee(owner,employeeCreateSchema.parse({
      employee_code:"E-42",full_name:"Employee",work_email:"employee@example.com",employment_type:"full_time",
      pan:"ABCDE1234F",aadhaar:"123456789012",current_address:"Current address",permanent_same_as_current:true,
    }),"");
    assert.deepEqual(result.login,provisionedLogin);
    assert.equal(record.permanent_address,"Current address");
    assert.deepEqual(decryptEmployeeIdentifiers(owner.tenantId,record.id as string,{
      ciphertext:record.government_id_encrypted as string,nonce:record.government_id_nonce as Buffer,
      tag:record.government_id_tag as Buffer,key_id:record.government_id_key_id as string,
    }),{pan:"ABCDE1234F",aadhaar:"123456789012"});
    const allSerialized=JSON.stringify({queries,audits,result});
    assert.equal(allSerialized.includes("ABCDE1234F"),false);
    assert.equal(allSerialized.includes("123456789012"),false);
    assert.equal("pan" in result,false);
    assert.equal("government_id_encrypted" in result,false);
  } finally {
    if(previous===undefined)delete process.env.HRMS_DATA_ENCRYPTION_KEY;else process.env.HRMS_DATA_ENCRYPTION_KEY=previous;
  }
});

test("employee creation rejects records beyond the subscription employee limit",async()=>{
  let inserted=false;
  let entitlementSql="";
  const tenantDb={withTenantTransaction:async(work:(value:unknown)=>Promise<unknown>)=>work({
    query:async(sql:string)=>{
      if(sql.includes("count(*)::integer AS used"))return {rows:[{used:20}],rowCount:1};
      if(sql.includes("INSERT INTO core_employees("))inserted=true;
      return {rows:[],rowCount:1};
    },
  })} as unknown as TenantDbService;
  const parentDb={query:async(sql:string)=>{
    if(sql.includes("employee_limit")){entitlementSql=sql;return {rows:[{employee_limit:20}],rowCount:1};}
    return {rows:[],rowCount:1};
  }} as unknown as PlatformDatabase;
  const service=new CoreService(tenantDb,parentDb);

  await assert.rejects(
    ()=>service.createEmployee(owner,employeeCreateSchema.parse({
      employee_code:"E-21",full_name:"Employee 21",work_email:"employee21@example.com",employment_type:"full_time",
    }),""),
    (error:unknown)=>error instanceof ConflictException&&
      (error.getResponse() as {code?:string}).code==="EMPLOYEE_LIMIT_REACHED",
  );
  assert.equal(inserted,false);
  assert.match(entitlementSql,/CASE WHEN s\.status='trial' THEN 20/);
});

test("employee summary includes the subscription employee-record limit",async()=>{
  let entitlementSql="";
  const tenantDb={withTenantTransaction:async(work:(value:unknown)=>Promise<unknown>)=>work({
    query:async()=>({rows:[{employees:20,active_employees:16,departments:4}],rowCount:1}),
  })} as unknown as TenantDbService;
  const parentDb={query:async(sql:string)=>{
    entitlementSql=sql;
    return {rows:[{employee_limit:20}],rowCount:1};
  }} as unknown as PlatformDatabase;
  const result=await new CoreService(tenantDb,parentDb).summary(owner);
  assert.deepEqual(result,{employees:20,active_employees:16,departments:4,employee_limit:20});
  assert.match(entitlementSql,/CASE WHEN s\.status='trial' THEN 20/);
});

test("failed employee login provisioning removes the new employee record",async()=>{
  const statements:string[]=[];
  const employeeId="20000000-0000-4000-8000-000000000042";
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string)=>{
        statements.push(sql);
        if(sql.includes("INSERT INTO core_employees"))return {rows:[{id:employeeId}],rowCount:1};
        return {rows:[],rowCount:1};
      },
    }),
  } as unknown as TenantDbService;
  const parentDb={query:async()=>({rows:[],rowCount:1})} as unknown as PlatformDatabase;
  const failedLogin={createPendingEmployeeLogin:async()=>{throw new ConflictException("Email already in use.");}} as never;
  const service=new CoreService(tenantDb,parentDb,undefined,failedLogin);

  await assert.rejects(
    ()=>service.createEmployee(owner,employeeCreateSchema.parse({
      employee_code:"E-42",full_name:"Employee",work_email:"taken@example.com",employment_type:"full_time",
    }),""),
    ConflictException,
  );
  assert.ok(statements.some(sql=>sql.includes("DELETE FROM core_employees")));
  assert.ok(statements.some(sql=>sql.includes("DELETE FROM core_employment_history")));
});

test("employee identifier updates preserve omitted values and clear only explicitly removed identifiers",async()=>{
  const previous=process.env.HRMS_DATA_ENCRYPTION_KEY;
  process.env.HRMS_DATA_ENCRYPTION_KEY="22".repeat(32);
  try {
    const id="20000000-0000-4000-8000-000000000001";
    const encrypted=encryptEmployeeIdentifiers(owner.tenantId,id,{pan:"ABCDE1234F",aadhaar:"123456789012"});
    let record:Record<string,unknown>={
      government_id_encrypted:encrypted.ciphertext,government_id_nonce:encrypted.nonce,
      government_id_tag:encrypted.tag,government_id_key_id:encrypted.key_id,
      permanent_same_as_current:true,current_address:"Before",permanent_address:"Before",
    };
    const logs:unknown[]=[];
    const tenantDb={withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string,params:unknown[]=[])=>{
        assert.equal(params[0],owner.tenantId);
        if(sql.includes("FOR UPDATE"))return {rows:[record],rowCount:1};
        if(sql.startsWith("UPDATE core_employees SET")){
          const assignments=sql.match(/SET (.*),updated_at=now\(\)/)![1].split(",");
          record={...record,...Object.fromEntries(assignments.map((assignment,index)=>[assignment.split("=")[0],params[index+2]]))};
          return {rows:[{id}],rowCount:1};
        }
        logs.push(params);return {rows:[],rowCount:1};
      },
    })} as unknown as TenantDbService;
    const parent={query:async(_sql:string,params:unknown[])=>{logs.push(params);return {rows:[]};}} as unknown as PlatformDatabase;
    const service=new CoreService(tenantDb,parent);
    await service.updateEmployee(owner,id,{pan:null,current_address:null},"");
    assert.equal(record.permanent_address,null);
    assert.deepEqual(decryptEmployeeIdentifiers(owner.tenantId,id,{
      ciphertext:record.government_id_encrypted as string,nonce:record.government_id_nonce as Buffer,
      tag:record.government_id_tag as Buffer,key_id:record.government_id_key_id as string,
    }),{pan:null,aadhaar:"123456789012"});
    await service.updateEmployee(owner,id,{aadhaar:null},"");
    assert.equal(record.government_id_encrypted,null);
    assert.equal(record.government_id_nonce,null);
    assert.equal(JSON.stringify(logs).includes("123456789012"),false);
  } finally {
    if(previous===undefined)delete process.env.HRMS_DATA_ENCRYPTION_KEY;else process.env.HRMS_DATA_ENCRYPTION_KEY=previous;
  }
});

test("department and employee list APIs use the verified tenant context",async()=>{
  const sql:string[]=[];
  const params:unknown[][]=[];
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(query:string,values:unknown[]=[])=>{sql.push(query);params.push(values);assert.equal(values[0],owner.tenantId);return {rows:[],rowCount:0};},
    }),
  } as unknown as TenantDbService;
  const service=new CoreService(tenantDb,{} as PlatformDatabase);
  await service.departments(owner,{limit:25,include_archived:false});
  const locationId="21000000-0000-4000-8000-000000000001";
  await service.employees(owner,{limit:25,location_id:locationId,employment_type:"contractor"});
  await service.employees(owner,{limit:25,page:2,location_id:locationId,sort:"department",direction:"desc"});
  assert.equal(sql.length,4);
  assert.ok(sql.every(query=>query.includes("tenant_id=$1")));
  assert.match(sql[1],/e\.location_id=\$4/);
  assert.match(sql[1],/e\.employment_type=\$5/);
  assert.deepEqual(params[1].slice(3,5),[locationId,"contractor"]);
  assert.match(sql[3],/ORDER BY d\.name DESC NULLS LAST,e\.id ASC/);
  assert.match(sql[3],/e\.location_id=\$4/);
  assert.equal(params[3][3],locationId);
  assert.deepEqual(params[3].slice(-2),[25,25]);
});

test("employee self-profile resolves only the linked login email and rejects HR roles",async()=>{
  const employee={id:"employee-user",tenantId:owner.tenantId,role:"employee",email:"Person@example.test",fullName:"Person"};
  const queries:Array<{sql:string;params:unknown[]}>=[];
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string,params:unknown[]=[])=>{
        queries.push({sql,params});
        return {rows:[{employee_code:"E-1",full_name:"Person",department_name:"People"}],rowCount:1};
      },
    }),
  } as unknown as TenantDbService;
  const service=new CoreService(tenantDb,{} as PlatformDatabase);
  const profile=await service.myProfile(employee);
  assert.equal((profile.employee as Record<string,unknown>).employee_code,"E-1");
  assert.match(queries[0].sql,/lower\(e\.work_email\)=lower\(\$2\)/);
  assert.equal(queries[0].params[0],owner.tenantId);
  assert.equal(queries[0].params[1],"Person@example.test");
  assert.doesNotMatch(queries[0].sql,/government|encrypted|bank/i);
  assert.equal(queries[0].sql.includes("WHERE e.tenant_id=$1 AND e.id=$2"),false);
  assert.throws(()=>service.myProfile(owner),ForbiddenException);
  assert.equal(queries.length,1);
});

test("organization masters are tenant-scoped and hide archived records by default",async()=>{
  const queries:{sql:string;params:unknown[]}[]=[];
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string,params:unknown[]=[])=>{queries.push({sql,params});return {rows:[],rowCount:0};},
    }),
  } as unknown as TenantDbService;
  const service=new CoreService(tenantDb,{} as PlatformDatabase);
  await service.designations(owner,{limit:25,include_archived:false});
  await service.locations(owner,{limit:25,include_archived:true});
  assert.equal(queries.length,3);
  assert.match(queries[0].sql,/information_schema\.columns/);
  assert.ok(queries.slice(1).every(query=>query.sql.includes("tenant_id=$1")));
  assert.match(queries[1].sql,/ds\.archived_at IS NULL/);
  assert.equal(queries[1].params[2],false);
  assert.equal(queries[2].params[2],true);
});

test("archived organization records cannot be newly assigned",async()=>{
  let inserted=false;
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string)=>{
        if(sql.includes("SELECT 1 FROM core_departments"))return {rows:[],rowCount:0};
        if(sql.includes("INSERT INTO core_employees"))inserted=true;
        return {rows:[],rowCount:0};
      },
    }),
  } as unknown as TenantDbService;
  const service=new CoreService(tenantDb,{query:async()=>({rows:[],rowCount:0})} as unknown as PlatformDatabase);
  await assert.rejects(()=>service.createEmployee(owner,{
    employee_code:"E-2",full_name:"Person",work_email:"person@example.com",employment_type:"full_time",status:"active",
    department_id:"20000000-0000-4000-8000-000000000099",
  },""),/active department/i);
  assert.equal(inserted,false);
});

test("unchanged archived assignments do not block unrelated employee edits",async()=>{
  const employeeId="20000000-0000-4000-8000-000000000098";
  const queries:string[]=[];
  const current={
    employee_code:"E-98",full_name:"Person",work_email:null,phone:null,
    employment_type:"full_time",status:"active",hire_date:null,job_title:"Analyst",
    department_id:"20000000-0000-4000-8000-000000000099",
    designation_id:null,location_id:null,manager_id:null,
  };
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string)=>{
        queries.push(sql);
        if(sql.includes("FROM core_employees WHERE tenant_id=$1 AND id=$2 FOR UPDATE"))return {rows:[current],rowCount:1};
        if(sql.includes("UPDATE core_employees"))return {rows:[{id:employeeId,job_title:"Senior Analyst"}],rowCount:1};
        if(sql.includes("INSERT INTO core_employment_history"))return {rows:[{id:"history-one"}],rowCount:1};
        return {rows:[],rowCount:0};
      },
    }),
  } as unknown as TenantDbService;
  const parentDb={
    query:async()=>({rows:[],rowCount:1}),
  } as unknown as PlatformDatabase;
  const service=new CoreService(tenantDb,parentDb);
  const result=await service.updateEmployee(owner,employeeId,{job_title:"Senior Analyst"},"");
  assert.equal(result.id,employeeId);
  assert.equal(queries.some(sql=>sql.includes("FROM core_departments")),false);
});

test("employee email edits update the linked workspace login", async () => {
  const employeeId = "20000000-0000-4000-8000-000000000097";
  const current = {
    company_id: null,
    employee_code: "E-97",
    full_name: "Aarav Sharma",
    work_email: "old@example.test",
    phone: null,
    employment_type: "full_time",
    status: "active",
    hire_date: null,
    job_title: "Analyst",
    department_id: null,
    designation_id: null,
    location_id: null,
    manager_id: null,
    permanent_same_as_current: false,
  };
  const updated = { ...current, work_email: "new@example.test" };
  const tenantDb = {
    withTenantTransaction: async (work: (client: unknown) => Promise<unknown>) => work({
      query: async (sql: string) => {
        if (sql.includes("FROM core_employees WHERE tenant_id=$1 AND id=$2 FOR UPDATE")) {
          return { rows: [current], rowCount: 1 };
        }
        if (sql.includes("UPDATE core_employees")) {
          return { rows: [{ id: employeeId, ...updated }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
    }),
  } as unknown as TenantDbService;
  const checks: unknown[][] = [];
  const syncs: unknown[][] = [];
  const loginProvisioning = {
    assertWorkEmailAvailable: async (...args: unknown[]) => { checks.push(args); },
    syncEmployeeLoginIdentity: async (...args: unknown[]) => { syncs.push(args); },
  } as never;
  const service = new CoreService(
    tenantDb,
    { query: async () => ({ rows: [], rowCount: 1 }) } as unknown as PlatformDatabase,
    undefined,
    loginProvisioning,
  );

  await service.updateEmployee(owner, employeeId, { work_email: "new@example.test" }, "");

  assert.equal(checks.length, 1);
  assert.deepEqual(checks[0], [
    { id: owner.id, tenantId: owner.tenantId },
    "old@example.test",
    "new@example.test",
    "E-97",
  ]);
  assert.equal(syncs.length, 1);
  assert.deepEqual(syncs[0]?.[1], {
    employee_code: "E-97",
    full_name: "Aarav Sharma",
    work_email: "old@example.test",
  });
  assert.deepEqual(syncs[0]?.[2], {
    employee_code: "E-97",
    full_name: "Aarav Sharma",
    work_email: "new@example.test",
  });
});

test("a department with active child departments cannot be archived",async()=>{
  let updated=false;
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string)=>{
        if(sql.includes("SELECT EXISTS(SELECT 1 FROM core_departments"))return {rows:[{used:true}],rowCount:1};
        if(sql.includes("UPDATE core_departments"))updated=true;
        return {rows:[],rowCount:0};
      },
    }),
  } as unknown as TenantDbService;
  const service=new CoreService(tenantDb,{} as PlatformDatabase);
  await assert.rejects(
    ()=>service.updateDepartment(owner,"20000000-0000-4000-8000-000000000099",{archived:true},""),
    ConflictException,
  );
  assert.equal(updated,false);
});

test("an employee cannot be assigned below their own reporting chain",async()=>{
  let employeeRead=false;
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string)=>{
        if(sql.includes("WITH RECURSIVE reports"))return {rows:[{cycle:true}],rowCount:1};
        if(sql.includes("FROM core_employees WHERE tenant_id=$1 AND id=$2 FOR UPDATE"))employeeRead=true;
        return {rows:[],rowCount:0};
      },
    }),
  } as unknown as TenantDbService;
  const service=new CoreService(tenantDb,{} as PlatformDatabase);
  await assert.rejects(
    ()=>service.updateEmployee(owner,"20000000-0000-4000-8000-000000000098",{
      manager_id:"20000000-0000-4000-8000-000000000099",
    },""),
    ConflictException,
  );
  assert.equal(employeeRead,false);
});

test("a new employee cannot be assigned an inactive or cross-tenant manager",async()=>{
  let inserted=false;
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string)=>{
        if(sql.includes("SELECT 1 FROM core_employees"))return {rows:[],rowCount:0};
        if(sql.includes("INSERT INTO core_employees"))inserted=true;
        return {rows:[],rowCount:0};
      },
    }),
  } as unknown as TenantDbService;
  const service=new CoreService(tenantDb,{query:async()=>({rows:[],rowCount:0})} as unknown as PlatformDatabase);
  await assert.rejects(()=>service.createEmployee(owner,{
    employee_code:"E-100",full_name:"Person",work_email:"person@example.com",employment_type:"full_time",status:"active",
    manager_id:"20000000-0000-4000-8000-000000000099",
  },""),/active employee from this workspace/i);
  assert.equal(inserted,false);
});

test("HR records reject users without a tenant or management role before DB access",async()=>{
  const service=new CoreService(db,{} as PlatformDatabase);
  assert.throws(()=>service.employees({...owner,role:"employee"},{limit:25}),ForbiddenException);
  await assert.rejects(()=>service.createDepartment({...owner,tenantId:null},{name:"People",code:"PEOPLE"}, ""),ForbiddenException);
});

test("an employee URL cannot expose another tenant's records",async()=>{
  const service=new CoreService(db,{} as PlatformDatabase);
  await assert.rejects(()=>service.updateEmployee(owner,"20000000-0000-4000-8000-000000000099",{status:"terminated"},""),NotFoundException);
});

test("employee profile and history queries stay tenant-scoped",async()=>{
  const sql:string[]=[];
  const employeeId="20000000-0000-4000-8000-000000000099";
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(query:string,params:unknown[]=[])=>{
        sql.push(query);
        assert.equal(params[0],owner.tenantId);
        if(query.includes("FROM core_employees e")) return {rows:[{id:employeeId,full_name:"Person"}],rowCount:1};
        return {rows:[],rowCount:0};
      },
    }),
  } as unknown as TenantDbService;
  const service=new CoreService(tenantDb,{} as PlatformDatabase);
  const result=await service.employeeProfile(owner,employeeId);
  assert.equal(result.employee.id,employeeId);
  assert.deepEqual(result.history,[]);
  assert.equal(sql.length,2);
  assert.ok(sql.every(query=>query.includes("tenant_id=$1")));
});

test("employee document listing is tenant-scoped and restricted to directory roles",async()=>{
  const statements:string[]=[];
  const employeeId="20000000-0000-4000-8000-000000000067";
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string,params:unknown[]=[])=>{
        statements.push(sql);
        if(sql.includes("to_regclass"))return {rows:[{ready:true}],rowCount:1};
        assert.equal(params[0],owner.tenantId);
        if(sql.startsWith("SELECT 1 FROM core_employees"))return {rows:[{ok:true}],rowCount:1};
        return {rows:[{id:"doc-one",file_name:"offer.pdf",media_type:"application/pdf",byte_size:12}],rowCount:1};
      },
    }),
  } as unknown as TenantDbService;
  const service=new CoreService(tenantDb,{} as PlatformDatabase);
  const result=await service.employeeDocuments(owner,employeeId);
  assert.equal(result.items.length,1);
  assert.ok(statements.filter(sql=>!sql.includes("to_regclass")).every(sql=>sql.includes("tenant_id=$1")));
  assert.throws(()=>service.employeeDocuments({...owner,role:"employee"},employeeId),ForbiddenException);
});

test("employee document self-service lists and downloads only the linked employee's files",async()=>{
  const employeeUser={...owner,role:"employee",email:"employee@example.test"};
  const statements:Array<{sql:string;params:unknown[]}>=[];
  const document={id:"doc-self",object_key:"private/object",document_type_name:"Offer letter",
    file_name:"offer.pdf",media_type:"application/pdf",byte_size:8,created_at:"2026-12-01T00:00:00.000Z"};
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string,params:unknown[]=[])=>{
        statements.push({sql,params});
        if(sql.includes("SELECT id FROM core_employees")&&sql.includes("lower(work_email)"))return {
          rows:[{id:"20000000-0000-4000-8000-000000000077"}],rowCount:1,
        };
        if(sql.includes("COALESCE(dt.name"))return {rows:[document],rowCount:1};
        if(sql.includes("d.object_key"))return {rows:[document],rowCount:1};
        return {rows:[],rowCount:0};
      },
    }),
  } as unknown as TenantDbService;
  const bytes=Buffer.from("%PDF-1.7");
  const storage={download:async(key:string)=>{assert.equal(key,"private/object");return bytes;}};
  const parentDb={query:async()=>({rows:[],rowCount:1})} as unknown as PlatformDatabase;
  const service=new CoreService(tenantDb,parentDb,storage as never);

  const listed=await service.myDocuments(employeeUser);
  const downloaded=await service.myDocumentContent(employeeUser,"doc-self","");
  assert.equal(listed.items[0].document_type_name,"Offer letter");
  assert.deepEqual(downloaded.bytes,bytes);
  const linkQueries=statements.filter(({sql})=>sql.includes("lower(work_email)"));
  assert.equal(linkQueries.length,2);
  assert.ok(linkQueries.every(({sql,params})=>{
    assert.ok(sql.includes("tenant_id=$1"));
    assert.equal(params[0],employeeUser.tenantId);
    assert.equal(params[1],employeeUser.email);
    return true;
  }));
  const documentQueries=statements.filter(({sql})=>sql.includes("d.tenant_id=$1"));
  assert.equal(documentQueries.length,2);
  assert.ok(documentQueries.every(({sql,params})=>{
    assert.ok(sql.includes("d.employee_id=$2"));
    assert.equal(params[0],employeeUser.tenantId);
    assert.equal(params[1],"20000000-0000-4000-8000-000000000077");
    return true;
  }));
});

test("employee document upload stores bytes privately and records tenant metadata",async()=>{
  const employeeId="20000000-0000-4000-8000-000000000068";
  const documentTypeId="20000000-0000-4000-8000-000000000069";
  const statements:{sql:string;params:unknown[]}[]=[];
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string,params:unknown[]=[])=>{
        statements.push({sql,params});
        if(sql.includes("to_regclass"))return {rows:[{ready:true}],rowCount:1};
        if(sql.startsWith("SELECT employment_type"))return {rows:[{employment_type:"full_time"}],rowCount:1};
        if(sql.includes("FROM core_document_types"))return {rows:[{
          id:documentTypeId,name:"Offer Letter",mandatory:false,expiry_applicable:false,
          applicable_employee_types:"",max_size_mb:10,allowed_formats:"pdf,jpg,jpeg,png",
        }],rowCount:1};
        return {rows:[{id:"doc-two",document_type_id:documentTypeId,file_name:"offer.pdf",media_type:"application/pdf",byte_size:8,created_at:new Date()}],rowCount:1};
      },
    }),
  } as unknown as TenantDbService;
  const writes:{key:string;bytes:Buffer}[]=[];
  const storage={
    upload:async(key:string,bytes:Buffer)=>{writes.push({key,bytes});},
    remove:async()=>{},
    download:async()=>Buffer.alloc(0),
  };
  const parentDb={query:async()=>({rows:[],rowCount:1})} as unknown as PlatformDatabase;
  const service=new CoreService(tenantDb,parentDb,storage as never);
  const bytes=Buffer.from("%PDF-1.7");
  const result=await service.addEmployeeDocument(owner,employeeId,documentTypeId,{
    fileName:"offer.pdf",mediaType:"application/pdf",format:"pdf",bytes,
  },"");
  assert.equal(result.id,"doc-two");
  assert.equal(writes.length,1);
  assert.deepEqual(writes[0].bytes,bytes);
  assert.match(writes[0].key,new RegExp(owner.tenantId));
  assert.match(writes[0].key,new RegExp(employeeId));
  assert.doesNotMatch(writes[0].key,/offer\.pdf/);
  const insert=statements.find(item=>item.sql.includes("INSERT INTO core_employee_documents"))!;
  assert.equal(insert.params[0],owner.tenantId);
  assert.equal(insert.params[1],employeeId);
  assert.equal(insert.params[2],documentTypeId);
  assert.equal(insert.params[3],writes[0].key);
  assert.equal(insert.params[7],owner.id);
  await assert.rejects(
    ()=>service.addEmployeeDocument({...owner,role:"employee"},employeeId,documentTypeId,{
      fileName:"offer.pdf",mediaType:"application/pdf",format:"pdf",bytes,
    },""),
    ForbiddenException,
  );
});

test("document uploads enforce each master type's employee, format and size rules",async()=>{
  const employeeId="20000000-0000-4000-8000-000000000074";
  const documentTypeId="20000000-0000-4000-8000-000000000075";
  const restrictions=[
    {applicable_employee_types:"contractor",max_size_mb:10,allowed_formats:"pdf"},
    {applicable_employee_types:"",max_size_mb:10,allowed_formats:"png"},
    {applicable_employee_types:"",max_size_mb:1,allowed_formats:"pdf"},
  ];
  for(const rules of restrictions){
    let stored=false;
    const tenantDb={
      withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
        query:async(sql:string)=>{
          if(sql.includes("to_regclass"))return {rows:[{ready:true}],rowCount:1};
          if(sql.startsWith("SELECT employment_type"))return {rows:[{employment_type:"full_time"}],rowCount:1};
          if(sql.includes("FROM core_document_types"))return {rows:[{
            id:documentTypeId,name:"Type",mandatory:false,expiry_applicable:false,
            ...rules,
          }],rowCount:1};
          return {rows:[],rowCount:0};
        },
      }),
    } as unknown as TenantDbService;
    const storage={upload:async()=>{stored=true;},remove:async()=>{},download:async()=>Buffer.alloc(0)};
    const service=new CoreService(tenantDb,{} as PlatformDatabase,storage as never);
    const bytes=rules.max_size_mb===1&&rules.allowed_formats==="pdf"
      ?Buffer.alloc(1024*1024+1):Buffer.from("%PDF-1.7");
    await assert.rejects(()=>service.addEmployeeDocument(owner,employeeId,documentTypeId,{
      fileName:"employee.pdf",mediaType:"application/pdf",format:"pdf",bytes,
    },""),BadRequestException);
    assert.equal(stored,false);
  }
});

test("employee document deletion removes only the selected tenant document and audits it",async()=>{
  const employeeId="20000000-0000-4000-8000-000000000071";
  const documentId="20000000-0000-4000-8000-000000000072";
  const calls:{sql:string;params:unknown[]}[]=[];
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string,params:unknown[]=[])=>{
        calls.push({sql,params});
        assert.equal(params[0],owner.tenantId);
        if(sql.includes("FOR UPDATE"))return {rows:[{
          id:documentId,object_key:`hrms/${owner.tenantId}/employees/${employeeId}/private-key`,
          document_type_id:"20000000-0000-4000-8000-000000000073",media_type:"application/pdf",byte_size:8,
        }],rowCount:1};
        return {rows:[{id:documentId,document_type_id:"20000000-0000-4000-8000-000000000073",media_type:"application/pdf",byte_size:8}],rowCount:1};
      },
    }),
  } as unknown as TenantDbService;
  const removals:string[]=[];
  const storage={upload:async()=>{},remove:async(key:string)=>{removals.push(key);},download:async()=>Buffer.alloc(0)};
  const service=new CoreService(tenantDb,{query:async()=>({rows:[],rowCount:1})} as unknown as PlatformDatabase,storage as never);
  const result=await service.deleteEmployeeDocument(owner,employeeId,documentId,"");
  assert.deepEqual(result,{deleted:true,id:documentId});
  assert.equal(removals.length,1);
  assert.match(removals[0]!,new RegExp(owner.tenantId));
  const deletion=calls.find(item=>item.sql.includes("DELETE FROM core_employee_documents"))!;
  assert.match(deletion.sql,/tenant_id=\$1 AND employee_id=\$2 AND id=\$3/);
  assert.equal(deletion.params[1],employeeId);
  assert.equal(deletion.params[2],documentId);
  await assert.rejects(()=>service.deleteEmployeeDocument({...owner,role:"employee"},employeeId,documentId,""),ForbiddenException);
});

test("employee documents from another employee or tenant cannot be retrieved",async()=>{
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string,params:unknown[]=[])=>{
        assert.equal(params[0],owner.tenantId);
        assert.match(sql,/d\.tenant_id=\$1 AND d\.employee_id=\$2 AND d\.id=\$3/);
        return {rows:[],rowCount:0};
      },
    }),
  } as unknown as TenantDbService;
  let downloaded=false;
  const storage={upload:async()=>{},remove:async()=>{},download:async()=>{downloaded=true;return Buffer.alloc(0);}};
  const service=new CoreService(tenantDb,{} as PlatformDatabase,storage as never);
  await assert.rejects(
    ()=>service.employeeDocumentContent(owner,"20000000-0000-4000-8000-000000000069","20000000-0000-4000-8000-000000000070",""),
    NotFoundException,
  );
  assert.equal(downloaded,false);
});

test("employee documents must be small, correctly named and match allowed file signatures",()=>{
  const pdf=Buffer.from("%PDF-1.7");
  const png=Buffer.from([137,80,78,71,13,10,26,10]);
  assert.deepEqual(
    validateEmployeeDocumentUpload(pdf,encodeURIComponent("offer.pdf"),"application/pdf"),
    {fileName:"offer.pdf",mediaType:"application/pdf",format:"pdf",bytes:pdf},
  );
  assert.equal(
    validateEmployeeDocumentUpload(png,encodeURIComponent("..\\photo.png"),"image/png").fileName,
    "photo.png",
  );
  assert.throws(()=>validateEmployeeDocumentUpload(pdf,"offer.pdf","image/png"),/contents must match/i);
  assert.throws(()=>validateEmployeeDocumentUpload(Buffer.alloc(10*1024*1024+1),"large.pdf","application/pdf"),/10 MB/i);
  assert.throws(()=>validateEmployeeDocumentUpload(Buffer.from("<svg/>"),"image.svg","image/svg+xml"),/PDF, JPG/i);
  assert.throws(()=>validateEmployeeDocumentUpload(pdf,"%","application/pdf"),/file name is invalid/i);
});

test("document type master provides the standard catalogue and validates upload rules",()=>{
  const definition=masterDefinition("document-types");
  assert.equal(definition.scope,"tenant");
  assert.equal(definition.tenantCatalogue?.length,18);
  assert.ok(definition.tenantCatalogue?.some((item)=>item.code==="INCREMENT_LETTER"));
  assert.equal(definition.dependencies[0]?.reference,"document_type_id");
  assert.ok(definition.tenantCatalogue?.every(item=>item.status==="active"&&item.mandatory===false&&item.expiry_applicable===false));
  const parsed=documentTypeSchema.parse({
    code:"passport",name:"Passport",applicable_employee_types:"FULL_TIME, contractor",
    allowed_formats:"PDF, JPG",max_size_mb:"4",
  });
  assert.equal(parsed.code,"PASSPORT");
  assert.equal(parsed.applicable_employee_types,"full_time,contractor");
  assert.equal(parsed.allowed_formats,"pdf,jpg");
  assert.equal(parsed.max_size_mb,4);
  assert.equal(parsed.status,"active");
  assert.throws(()=>documentTypeSchema.parse({
    code:"bad",name:"Invalid",allowed_formats:"svg",
  }),/PDF, JPG, JPEG or PNG/i);
});

test("HR can assign tenant-scoped onboarding steps and employees cannot manage the HR checklist",async()=>{
  const employeeId="20000000-0000-4000-8000-000000000081";
  const statements:{sql:string;params:unknown[]}[]=[];
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string,params:unknown[]=[])=>{
        statements.push({sql,params});
        if(sql.startsWith("SELECT id FROM core_employees"))return {rows:[{id:employeeId}],rowCount:1};
        return {rows:[{
          id:"80000000-0000-4000-8000-000000000081",employee_id:employeeId,
          title:"Read the handbook",description:"Review the team guide",status:"not_started",
        }],rowCount:1};
      },
    }),
  } as unknown as TenantDbService;
  const audits:{sql:string;params:unknown[]}[]=[];
  const parentDb={query:async(sql:string,params:unknown[]=[])=>{audits.push({sql,params});return {rows:[],rowCount:1};}} as unknown as PlatformDatabase;
  const service=new CoreService(tenantDb,parentDb);
  const created=await service.createOnboardingTask(owner,{
    employee_id:employeeId,title:"Read the handbook",description:"Review the team guide",due_date:"2026-12-01",
  },"");
  assert.equal(created.title,"Read the handbook");
  assert.equal(statements[1].params[0],owner.tenantId);
  assert.equal(statements[1].params[1],employeeId);
  assert.equal(audits.length,1);
  await assert.rejects(()=>service.createOnboardingTask({...owner,role:"employee"},{
    employee_id:employeeId,title:"Unauthorized",
  },""),ForbiddenException);
  assert.equal(statements.length,2);
});

test("employees can only list and update onboarding steps linked to their own work email",async()=>{
  const employeeId="20000000-0000-4000-8000-000000000082";
  const ownTaskId="80000000-0000-4000-8000-000000000082";
  const employeeUser={id:"employee-user",tenantId:owner.tenantId,role:"employee",email:"person@example.test",fullName:"Person"};
  const statements:{sql:string;params:unknown[]}[]=[];
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string,params:unknown[]=[])=>{
        statements.push({sql,params});
        if(sql.includes("lower(work_email)=lower($2)"))return {rows:[{id:employeeId,full_name:"Person"}],rowCount:1};
        if(sql.startsWith("SELECT id,title,description"))return {rows:[{id:ownTaskId,title:"Read the handbook",status:"not_started"}],rowCount:1};
        if(sql.startsWith("UPDATE core_onboarding_tasks")) {
          if(params[2]!==ownTaskId)return {rows:[],rowCount:0};
          return {rows:[{id:ownTaskId,title:"Read the handbook",status:params[3]}],rowCount:1};
        }
        return {rows:[],rowCount:0};
      },
    }),
  } as unknown as TenantDbService;
  const parentDb={query:async()=>({rows:[],rowCount:1})} as unknown as PlatformDatabase;
  const service=new CoreService(tenantDb,parentDb);
  const listed=await service.myOnboardingTasks(employeeUser);
  assert.equal(listed.employee.full_name,"Person");
  assert.equal(listed.items.length,1);
  assert.equal(statements[0].params[0],owner.tenantId);
  assert.equal(statements[0].params[1],employeeUser.email);
  const updated=await service.updateMyOnboardingTask(employeeUser,ownTaskId,{status:"completed"},"");
  assert.equal(updated.status,"completed");
  assert.match(statements.at(-1)!.sql,/tenant_id=\$1 AND employee_id=\$2 AND id=\$3/);
  await assert.rejects(
    ()=>service.updateMyOnboardingTask(employeeUser,"80000000-0000-4000-8000-000000000099",{status:"completed"},""),
    NotFoundException,
  );
});

test("offboarding contracts require a date and a non-empty bounded checklist",()=>{
  const valid = {
    employee_id:"20000000-0000-4000-8000-000000000083",
    last_working_day:"2026-12-10",
    tasks:[{title:"Transfer work",due_date:"2026-12-10"}],
  };
  assert.equal(offboardingCaseCreateSchema.safeParse(valid).success,true);
  assert.equal(offboardingCaseCreateSchema.safeParse({...valid,tasks:[]}).success,false);
  assert.equal(offboardingCaseCreateSchema.safeParse({...valid,last_working_day:"not-a-date"}).success,false);
  assert.equal(offboardingCaseCreateSchema.safeParse({...valid,unexpected:"value"}).success,false);
  assert.equal(offboardingCaseListSchema.safeParse({status:"cancelled"}).success,true);
  assert.equal(offboardingTaskCreateSchema.safeParse({title:"Return device"}).success,true);
  assert.equal(offboardingTaskUpdateSchema.safeParse({status:"completed"}).success,true);
  assert.equal(offboardingTaskUpdateSchema.safeParse({status:"unknown"}).success,false);
});

test("HR can start a tenant-scoped offboarding case with checklist items",async()=>{
  const employeeId="20000000-0000-4000-8000-000000000084";
  const caseId="80000000-0000-4000-8000-000000000084";
  const statements:{sql:string;params:unknown[]}[]=[];
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string,params:unknown[]=[])=>{
        statements.push({sql,params});
        if(sql.includes("SELECT id,status,hire_date FROM core_employees")) {
          return {rows:[{id:employeeId,status:"active",hire_date:"2026-01-01"}],rowCount:1};
        }
        if(sql.includes("SELECT id FROM core_offboarding_cases")) return {rows:[],rowCount:0};
        if(sql.startsWith("INSERT INTO core_offboarding_cases")) {
          return {rows:[{id:caseId,employee_id:employeeId,status:"in_progress"}],rowCount:1};
        }
        if(sql.startsWith("INSERT INTO core_offboarding_tasks")) {
          return {rows:[{id:"task-one",title:params[3],status:"not_started"}],rowCount:1};
        }
        return {rows:[],rowCount:0};
      },
    }),
  } as unknown as TenantDbService;
  const audits:{sql:string;params:unknown[]}[]=[];
  const parentDb={query:async(sql:string,params:unknown[]=[])=>{audits.push({sql,params});return {rows:[],rowCount:1};}} as unknown as PlatformDatabase;
  const service=new CoreService(tenantDb,parentDb);
  const created=await service.createOffboardingCase(owner,{
    employee_id:employeeId,last_working_day:"2026-12-10",tasks:[{title:"Transfer work"}],
  },"");
  assert.equal(created.id,caseId);
  assert.equal(created.tasks.length,1);
  assert.equal(statements[0].params[0],owner.tenantId);
  assert.match(statements[0].sql,/FOR UPDATE/);
  assert.equal(statements.at(-1)?.params[3],"Transfer work");
  assert.equal(audits.length,1);
  await assert.rejects(()=>service.createOffboardingCase({...owner,role:"employee"},{
    employee_id:employeeId,last_working_day:"2026-12-10",tasks:[{title:"Restricted"}],
  },""),ForbiddenException);
  assert.equal(statements.length,4);
});

test("offboarding completion requires the due date and checklist, then retains employment history",async()=>{
  const caseId="80000000-0000-4000-8000-000000000085";
  const employeeId="20000000-0000-4000-8000-000000000085";
  const statements:{sql:string;params:unknown[]}[]=[];
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string,params:unknown[]=[])=>{
        statements.push({sql,params});
        if(sql.includes("SELECT c.employee_id,c.last_working_day")) {
          return {rows:[{employee_id:employeeId,last_working_day:"2026-11-18",status:"in_progress",employee_status:"active"}],rowCount:1};
        }
        if(sql.startsWith("SELECT $1::date")) return {rows:[{effective:true}],rowCount:1};
        if(sql.includes("FROM core_offboarding_tasks")) return {rows:[{total:2,incomplete:0}],rowCount:1};
        if(sql.startsWith("UPDATE core_offboarding_cases")) {
          return {rows:[{id:caseId,employee_id:employeeId,status:"completed",last_working_day:"2026-11-18"}],rowCount:1};
        }
        return {rows:[],rowCount:1};
      },
    }),
  } as unknown as TenantDbService;
  const audits:{sql:string;params:unknown[]}[]=[];
  const parentDb={query:async(sql:string,params:unknown[]=[])=>{audits.push({sql,params});return {rows:[],rowCount:1};}} as unknown as PlatformDatabase;
  const service=new CoreService(tenantDb,parentDb);
  const complete=await service.completeOffboardingCase(owner,caseId,"");
  assert.equal(complete.status,"completed");
  assert.ok(statements.some(item=>item.sql.startsWith("UPDATE core_employees SET status='terminated'")));
  assert.ok(statements.some(item=>item.sql.includes("INSERT INTO core_employment_history")));
  assert.ok(statements.some(item=>item.sql.includes("status_change")));
  assert.equal(audits.length,1);
  assert.equal(audits[0].params[2],"hrms.offboarding.case.completed");
});

test("offboarding checklist updates lock the case and stay tenant-scoped",async()=>{
  const caseId="80000000-0000-4000-8000-000000000087";
  const taskId="90000000-0000-4000-8000-000000000087";
  const statements:{sql:string;params:unknown[]}[]=[];
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string,params:unknown[]=[])=>{
        statements.push({sql,params});
        if(sql.includes("SELECT status FROM core_offboarding_cases")) return {rows:[{status:"in_progress"}],rowCount:1};
        if(sql.startsWith("UPDATE core_offboarding_tasks")) return {rows:[{id:taskId,status:params[3]}],rowCount:1};
        return {rows:[],rowCount:0};
      },
    }),
  } as unknown as TenantDbService;
  const audits:{sql:string;params:unknown[]}[]=[];
  const parentDb={query:async(sql:string,params:unknown[]=[])=>{audits.push({sql,params});return {rows:[],rowCount:1};}} as unknown as PlatformDatabase;
  const service=new CoreService(tenantDb,parentDb);
  const updated=await service.updateOffboardingTask(owner,caseId,taskId,{status:"completed"},"");
  assert.equal(updated.status,"completed");
  assert.match(statements[0].sql,/FOR UPDATE/);
  assert.equal(statements[0].params[0],owner.tenantId);
  assert.match(statements[1].sql,/tenant_id=\$1 AND offboarding_case_id=\$2 AND id=\$3/);
  assert.equal(audits.length,1);
});

test("offboarding cannot terminate an employee before all checklist items are done",async()=>{
  const caseId="80000000-0000-4000-8000-000000000086";
  const statements:string[]=[];
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string)=>{
        statements.push(sql);
        if(sql.includes("SELECT c.employee_id,c.last_working_day")) {
          return {rows:[{employee_id:"20000000-0000-4000-8000-000000000086",last_working_day:"2026-11-18",status:"in_progress",employee_status:"active"}],rowCount:1};
        }
        if(sql.startsWith("SELECT $1::date")) return {rows:[{effective:true}],rowCount:1};
        if(sql.includes("FROM core_offboarding_tasks")) return {rows:[{total:2,incomplete:1}],rowCount:1};
        return {rows:[],rowCount:0};
      },
    }),
  } as unknown as TenantDbService;
  const service=new CoreService(tenantDb,{query:async()=>({rows:[],rowCount:1})} as unknown as PlatformDatabase);
  await assert.rejects(()=>service.completeOffboardingCase(owner,caseId,""),ConflictException);
  assert.equal(statements.some(sql=>sql.startsWith("UPDATE core_employees SET status='terminated'")),false);
  assert.equal(statements.some(sql=>sql.startsWith("INSERT INTO core_employment_history")),false);
});

test("terminated employees lose HRMS self-service access",async()=>{
  const employeeUser={id:"employee-user",tenantId:owner.tenantId,role:"employee",email:"person@example.test",fullName:"Person"};
  const statements:string[]=[];
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string)=>{
        statements.push(sql);
        if(sql.includes("lower(work_email)=lower($2)")) return {rows:[],rowCount:0};
        return {rows:[],rowCount:0};
      },
    }),
  } as unknown as TenantDbService;
  const service=new CoreService(tenantDb,{query:async()=>({rows:[],rowCount:1})} as unknown as PlatformDatabase);
  await assert.rejects(()=>service.myOnboardingTasks(employeeUser),ForbiddenException);
  assert.match(statements[0],/status<>'terminated'/);
});

test("HR contracts reject unknown payroll fields and invalid list limits",()=>{
  assert.equal(departmentCreateSchema.safeParse({name:"People",code:"PEOPLE",tenant_id:owner.tenantId}).success,false);
  assert.equal(employeeCreateSchema.safeParse({
    employee_code:"E-1",full_name:"Person",employment_type:"full_time",
    salary_encrypted:"not-for-API",tenant_id:owner.tenantId,
  }).success,false);
  assert.equal(listSchema.safeParse({limit:1000}).success,false);
  assert.equal(employeeListSchema.safeParse({employment_type:"temporary"}).success,false);
  assert.equal(employeeListSchema.safeParse({employment_type:"contractor"}).success,true);
  assert.equal(employeeListSchema.safeParse({location_id:"21000000-0000-4000-8000-000000000001"}).success,true);
  assert.equal(employeeListSchema.safeParse({location_id:"not-a-uuid"}).success,false);
  assert.equal(employeeListSchema.safeParse({page:1,sort:"department",direction:"desc"}).success,true);
  assert.equal(employeeListSchema.safeParse({page:1,sort:"untrusted_sql"}).success,false);
  assert.equal(employeeHistoryCreateSchema.safeParse({
    change_type:"promotion",effective_date:"2026-11-17",details:"Promoted to senior specialist",
  }).success,true);
  assert.equal(employeeHistoryCreateSchema.safeParse({
    change_type:"promotion",effective_date:"not-a-date",details:"Updated",
  }).success,false);
  assert.equal(masterListSchema.parse({include_archived:"true"}).include_archived,true);
  assert.equal(masterListSchema.parse({include_archived:"false"}).include_archived,false);
  assert.equal(departmentUpdateSchema.safeParse({archived:true}).success,true);
  assert.equal(designationCreateSchema.safeParse({name:"Senior Analyst",level:"L2"}).success,true);
  assert.equal(locationCreateSchema.safeParse({
    name:"Noida",country_code:"in",timezone:"Asia/Kolkata",
  }).success,true);
  assert.equal(locationCreateSchema.safeParse({
    name:"Unknown",country_code:"IND",timezone:"invalid",
  }).success,false);
  assert.equal(employeeCreateSchema.safeParse({
    employee_code:"E-1",full_name:"Person",employment_type:"full_time",
    hire_date:"2026-11-17",
  }).success,false);
  assert.equal(employeeCreateSchema.safeParse({
    employee_code:"E-1",full_name:"Person",employment_type:"full_time",
    work_email:"person@example.com",hire_date:"2026-11-17",
  }).success,true);
  assert.equal(onboardingTaskCreateSchema.safeParse({
    employee_id:"20000000-0000-4000-8000-000000000001",
    title:"Read the handbook",description:"First week basics",due_date:"2026-11-24",
  }).success,true);
  assert.equal(onboardingTaskCreateSchema.safeParse({
    employee_id:"20000000-0000-4000-8000-000000000001",title:" ",
  }).success,false);
  assert.equal(onboardingTaskUpdateSchema.safeParse({tenant_id:owner.tenantId}).success,false);
  assert.equal(onboardingTaskStatusSchema.safeParse({status:"cancelled"}).success,false);
});

test("skill categories are saved together, only where they changed", async () => {
  const skill = "30000000-0000-4000-8000-000000000001";
  const [first, second, missing] = ["1", "2", "3"].map((end) => `20000000-0000-4000-8000-00000000000${end}`) as [string, string, string];
  const writes: Array<{ sql: string; params: unknown[] }> = [];
  const audits: unknown[][] = [];
  const tenantDb = { withTenantTransaction: async (work: (client: unknown) => Promise<unknown>) => work({
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes("information_schema.columns")) return { rows: [{ ready: true }], rowCount: 1 };
      if (sql.includes("core_company_setup_option_masters")) return { rows: [{ id: skill }], rowCount: 1 };
      if (sql.includes("FOR UPDATE")) {
        const rows = [{ id: first, skill_option_id: null }, { id: second, skill_option_id: skill }].filter((row) => (params[1] as string[]).includes(row.id));
        return { rows, rowCount: rows.length };
      }
      writes.push({ sql, params });
      return { rows: [], rowCount: (params[1] as string[]).length };
    },
  }) } as unknown as TenantDbService;
  const service = new CoreService(tenantDb, { query: async (_sql: string, params: unknown[]) => { audits.push(params); return { rows: [], rowCount: 1 }; } } as unknown as PlatformDatabase);

  const result = await service.updateEmployeeSkills(owner, { items: [first, second].map((id) => ({ id, skill_option_id: skill })) }, "");
  assert.equal(result.updated, 1);
  assert.deepEqual(writes.map((write) => write.params[1]), [[first], [first]]);
  assert.match(writes[1]!.sql, /core_employment_history/);
  assert.equal(audits.length, 1);

  writes.length = 0;
  await assert.rejects(() => service.updateEmployeeSkills(owner, { items: [first, missing].map((id) => ({ id, skill_option_id: skill })) }, ""), /no longer available/);
  assert.equal(writes.length, 0);
  assert.throws(() => service.employeeSkills({ ...owner, role: "employee" }));
});
