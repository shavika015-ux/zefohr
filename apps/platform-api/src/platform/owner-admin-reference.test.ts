import test from "node:test";
import assert from "node:assert/strict";
import { ConflictException, ForbiddenException } from "@nestjs/common";
import type { PlatformDatabase } from "../database/platform-database.js";
import { OwnerAdminReferenceService } from "./owner-admin-reference.service.js";

const admin={id:"platform-admin",tenantId:null,role:"platform_admin"};

test("shared geography writes require a tenantless platform administrator",async()=>{
  const service=new OwnerAdminReferenceService({} as PlatformDatabase);
  await assert.rejects(()=>service.listGeography({...admin,role:"owner"},"countries"),ForbiddenException);
  await assert.rejects(()=>service.listGeography({...admin,tenantId:"tenant-1"},"countries"),ForbiddenException);
});

test("state references and their platform audit event commit in one transaction",async()=>{
  const statements:{sql:string;values:unknown[]}[]=[];
  const stateId="30000000-0000-4000-8000-000000000003";
  const database={
    transaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string,values:unknown[]=[])=>{
        statements.push({sql,values});
        if(sql.includes("FROM platform_geo_countries WHERE id="))
          return {rows:[{id:values[0]}],rowCount:1};
        if(sql.startsWith("INSERT INTO platform_geo_states"))
          return {rows:[{id:stateId,code:"DL",name:"Delhi",status:"active"}],rowCount:1};
        return {rows:[],rowCount:1};
      },
    }),
  } as unknown as PlatformDatabase;
  const service=new OwnerAdminReferenceService(database);
  const row=await service.createGeography(admin,"states",{
    country_id:"20000000-0000-4000-8000-000000000002",code:"DL",name:"Delhi",status:"active",
  });
  assert.equal(row.id,stateId);
  const insert=statements.findIndex(({sql})=>sql.startsWith("INSERT INTO platform_geo_states"));
  const audit=statements.findIndex(({sql})=>sql.includes("INSERT INTO audit_log"));
  assert.ok(insert>=0&&audit>insert);
  assert.equal(statements[audit]!.values[1],"platform.geography.states.created");
});

test("holiday templates cannot publish without source citations for every date",async()=>{
  const statements:string[]=[];
  const database={
    transaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string)=>{
        statements.push(sql);
        if(sql.includes("FROM platform_holiday_templates t"))
          return {rows:[{
            id:"40000000-0000-4000-8000-000000000004",state_id:null,calendar_year:2027,
            version:1,name:"Annual reference",optional_holiday_limit:0,status:"draft",
            holidays:[{holiday_date:"2027-01-01",name:"Holiday",kind:"public",source_reference:null}],
          }],rowCount:1};
        return {rows:[],rowCount:1};
      },
    }),
  } as unknown as PlatformDatabase;
  const service=new OwnerAdminReferenceService(database);
  await assert.rejects(
    ()=>service.publishHolidayTemplate(admin,"40000000-0000-4000-8000-000000000004"),
    ConflictException,
  );
  assert.equal(statements.some((sql)=>sql.startsWith("UPDATE platform_holiday_templates")),false);
  assert.equal(statements.some((sql)=>sql.includes("INSERT INTO audit_log")),false);
});

test("template dates are replaced by archiving prior rows, never deleting them",async()=>{
  const statements:{sql:string;values:unknown[]}[]=[];
  const database={
    transaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string,values:unknown[]=[])=>{
        statements.push({sql,values});
        if(sql.includes("FROM platform_holiday_templates WHERE id=$1 FOR UPDATE"))
          return {rows:[{id:"50000000-0000-4000-8000-000000000005",state_id:null,calendar_year:2027,status:"draft"}],rowCount:1};
        if(sql.includes("FROM platform_holiday_templates t"))
          return {rows:[{id:"50000000-0000-4000-8000-000000000005",state_id:null,calendar_year:2027,
            version:1,name:"Updated",optional_holiday_limit:1,status:"draft",holidays:[]}],rowCount:1};
        if(sql.startsWith("UPDATE platform_holiday_templates"))
          return {rows:[{id:"50000000-0000-4000-8000-000000000005"}],rowCount:1};
        return {rows:[],rowCount:1};
      },
    }),
  } as unknown as PlatformDatabase;
  const service=new OwnerAdminReferenceService(database);
  const updated=await service.updateHolidayTemplate(admin,"50000000-0000-4000-8000-000000000005",{
    state_id:null,calendar_year:2027,name:"Updated",optional_holiday_limit:1,change_note:"",
    holidays:[{holiday_date:"2027-02-01",name:"Observed day",kind:"optional",source_reference:"Official gazette"}],
  });
  assert.equal(updated.name,"Updated");
  assert.ok(statements.some(({sql})=>sql.startsWith("UPDATE platform_holiday_template_dates SET archived_at=now()")));
  assert.equal(statements.some(({sql})=>sql.startsWith("DELETE FROM platform_holiday_template_dates")),false);
  assert.ok(statements.some(({sql})=>sql.includes("INSERT INTO audit_log")));
});
