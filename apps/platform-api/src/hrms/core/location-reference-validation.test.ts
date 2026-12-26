import assert from "node:assert/strict";
import test from "node:test";
import { BadRequestException } from "@nestjs/common";
import { LocationExtensionsService } from "./location-extensions.service.js";
import { locationCreateSchema, locationUpdateSchema } from "./core.schema.js";

type QueryClient={
  query:(sql:string,values?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount:number}>;
};
const validate=(service:LocationExtensionsService)=>(
  service as unknown as {
    validateLocationProfile:(client:QueryClient,tenant:string,input:unknown,current?:Record<string,unknown>)=>Promise<void>;
  }
).validateLocationProfile;

const validInput=()=>locationCreateSchema.parse({
  name:"Pune Office",city:"Pune",state:"Maharashtra",country_code:"IN",timezone:"Asia/Kolkata",
  company_id:"11111111-1111-4111-8111-111111111111",code:"LOC-0001",
});

test("new work locations require active country, state, city and location-code master values",async()=>{
  const statements:string[]=[];
  const client:QueryClient={query:async(sql,values=[])=>{
    statements.push(sql);
    if(sql.includes("FROM core_hr_countries"))return {rows:[{id:"country-id"}],rowCount:1};
    if(sql.includes("FROM core_hr_states"))return {rows:[{id:"state-id"}],rowCount:1};
    if(sql.includes("FROM core_hr_cities"))return {rows:[{exists:true}],rowCount:1};
    if(sql.includes("FROM core_hr_location_codes"))return {rows:[{exists:true}],rowCount:1};
    if(sql.includes("FROM core_legal_entities"))return {rows:[{exists:true}],rowCount:1};
    return {rows:[],rowCount:0};
  }};
  const service=new LocationExtensionsService({} as never,{query:async()=>({rows:[],rowCount:0})} as never);
  await validate(service).call(service,client,"tenant-id",validInput());
  assert.ok(statements.some(sql=>sql.includes("core_hr_countries")));
  assert.ok(statements.some(sql=>sql.includes("core_hr_states")));
  assert.ok(statements.some(sql=>sql.includes("core_hr_cities")));
  assert.ok(statements.some(sql=>sql.includes("core_hr_location_codes")));
});

test("new work locations reject codes that are not active master entries",async()=>{
  const client:QueryClient={query:async(sql)=>{
    if(sql.includes("FROM core_hr_countries"))return {rows:[{id:"country-id"}],rowCount:1};
    if(sql.includes("FROM core_hr_location_codes"))return {rows:[],rowCount:0};
    return {rows:[],rowCount:0};
  }};
  const service=new LocationExtensionsService({} as never,{query:async()=>({rows:[],rowCount:0})} as never);
  await assert.rejects(
    ()=>validate(service).call(service,client,"tenant-id",validInput()),
    BadRequestException,
  );
});

test("work locations accept active platform states and minimum-wage zones",async()=>{
  const platformQueries:string[]=[];
  const client:QueryClient={query:async(sql)=>{
    if(sql.includes("FROM core_hr_countries"))return {rows:[{id:"country-id"}],rowCount:1};
    if(sql.includes("FROM core_hr_location_codes"))return {rows:[{exists:true}],rowCount:1};
    if(sql.includes("FROM core_legal_entities"))return {rows:[{exists:true}],rowCount:1};
    return {rows:[],rowCount:0};
  }};
  const parent={query:async(sql:string)=>{
    platformQueries.push(sql);
    return {rows:[{id:"platform-state"}],rowCount:1};
  }};
  const service=new LocationExtensionsService({} as never,parent as never);
  await validate(service).call(service,client,"tenant-id",locationCreateSchema.parse({
    ...validInput(),city:null,state:"Delhi",minimum_wage_zone:"Zone A",
  }));
  assert.ok(platformQueries.some(sql=>sql.includes("FROM platform_geo_states")));
  assert.ok(platformQueries.some(sql=>sql.includes("FROM platform_minimum_wage_zones")));
});

test("unchanged legacy location values remain editable while new values must use masters",async()=>{
  const queries:string[]=[];
  const client:QueryClient={query:async(sql)=>{
    queries.push(sql);
    return {rows:[],rowCount:0};
  }};
  const service=new LocationExtensionsService({} as never,{} as never);
  const edit=locationUpdateSchema.parse({name:"Legacy office renamed"});
  await validate(service).call(service,client,"tenant-id",edit,{
    id:"22222222-2222-4222-8222-222222222222",name:"Legacy office",country_code:"ZZ",
    state:"Old region",city:"Old town",code:null,company_id:null,
  });
  assert.deepEqual(queries,[]);
});
