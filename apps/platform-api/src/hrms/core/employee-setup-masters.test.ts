import assert from "node:assert/strict";
import test from "node:test";
import { documentChecklistSchema, employeeLookupSchema } from "./employee-setup-masters.schema.js";
import { cleanInput, masterDefinition, queryFor } from "../master-registry.js";

const categoryId="10000000-0000-4000-8000-000000000001";

test("employee reference masters normalize values and preserve optional status and dates",()=>{
  const parsed=employeeLookupSchema.parse({
    code:"tech",name:"  Data   Science  ",category:"Analytics",status:"active",
    effective_from:"2026-01-01",
  });
  assert.equal(parsed.code,"TECH");
  assert.equal(parsed.name,"Data Science");
  assert.equal(parsed.category,"Analytics");
  assert.equal(employeeLookupSchema.safeParse({...parsed,effective_to:"2025-12-31"}).success,false);
  assert.equal(employeeLookupSchema.safeParse({...parsed,unexpected:"field"}).success,false);
});

test("document checklist codes normalize, deduplicate and require valid active configurations",()=>{
  const parsed=documentChecklistSchema.parse({
    code:"new-hire",name:"New hire pack",employee_category_id:categoryId,
    employee_type:"full_time",document_type_codes:"aadhaar, PAN; PAN",status:"active",
  });
  assert.equal(parsed.code,"NEW-HIRE");
  assert.deepEqual(parsed.document_type_codes,["AADHAAR","PAN"]);
  assert.equal(documentChecklistSchema.safeParse({
    code:"empty",name:"Empty",document_type_codes:[],status:"active",
  }).success,false);
  assert.equal(documentChecklistSchema.safeParse({
    code:"bad-type",name:"Bad type",employee_type:"seasonal",document_type_codes:["PAN"],
  }).success,false);
  assert.equal(documentChecklistSchema.safeParse({
    code:"bad-code",name:"Bad code",document_type_codes:["not a code"],
  }).success,false);
});

test("employee setup masters are tenant-owned, independently sortable, and top up without overwriting",()=>{
  for(const key of [
    "employee-categories","education-levels","qualifications","specializations",
    "institutions","skills","relationship-types","separation-reasons","asset-types",
  ]){
    const definition=masterDefinition(key);
    assert.equal(definition.scope,"tenant");
    assert.ok(definition.table.startsWith("core_"));
    assert.equal(queryFor(definition,{sort:"name"}).sort,"name");
    assert.throws(()=>queryFor(definition,{sort:"__proto__"}));
  }
  const categories=masterDefinition("employee-categories");
  assert.equal(categories.tenantSeedClaims,"tenant-masters");
  assert.deepEqual(categories.dependencies.map(item=>item.reference),["employee_category_id","employee_category_id"]);
  const institutions=masterDefinition("institutions");
  assert.equal(institutions.tenantCatalogue,undefined);
  assert.throws(()=>cleanInput(categories,{code:"A",name:"A",unexpected:"value"}));
  assert.throws(()=>masterDefinition("core_employee_categories"));
});
