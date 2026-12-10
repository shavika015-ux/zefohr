import assert from "node:assert/strict";
import test from "node:test";
import { ConflictException } from "@nestjs/common";
import type { TenantDbService } from "../../database/tenant-db.service.js";
import type { CoreUser } from "./core.service.js";
import { ReportingRelationshipsService } from "./reporting-relationships.service.js";

const user:CoreUser={
  id:"10000000-0000-4000-8000-000000000001",
  tenantId:"10000000-0000-4000-8000-000000000002",
  role:"owner",
  fullName:"Workspace owner",
};

test("typed reporting creation rejects an overlapping duplicate membership",async()=>{
  const employeeId="20000000-0000-4000-8000-000000000001";
  const managerId="20000000-0000-4000-8000-000000000002";
  const typeId="30000000-0000-4000-8000-000000000001";
  const queries:string[]=[];
  const client={
    query:async(sql:string)=>{
      queries.push(sql);
      if(sql.includes("to_regclass"))return {rows:[{ready:true}],rowCount:1};
      if(sql.includes("SELECT allowed"))return {rows:[{allowed:true}],rowCount:1};
      if(sql.includes("SELECT 1 FROM core_legal_entities"))return {rows:[{exists:true}],rowCount:1};
      if(sql.includes("SELECT id FROM core_employees"))return {rows:[{id:employeeId},{id:managerId}],rowCount:2};
      if(sql.includes("SELECT type.id FROM core_reporting_types"))return {rows:[{id:typeId}],rowCount:1};
      if(sql.includes("SELECT id FROM core_employee_reporting_relationships")&&sql.includes("effective_to IS NULL")) {
        return {rows:[{id:"40000000-0000-4000-8000-000000000001"}],rowCount:1};
      }
      return {rows:[],rowCount:0};
    },
  };
  const db={
    withTenantTransaction:async(work:(value:unknown)=>Promise<unknown>)=>work(client),
  } as unknown as TenantDbService;
  const service=new ReportingRelationshipsService(db);

  await assert.rejects(
    ()=>service.create(user,{
      company_id:"50000000-0000-4000-8000-000000000001",
      employee_id:employeeId,
      manager_employee_id:managerId,
      reporting_type_id:typeId,
      effective_from:"2026-12-01",
      effective_to:null,
    }),
    (error:unknown)=>error instanceof ConflictException
      &&error.message.includes("same reporting relationship for an overlapping date range"),
  );
  assert.equal(queries.some(sql=>sql.includes("INSERT INTO core_employee_reporting_relationships")),false);
});
