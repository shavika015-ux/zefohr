import test from "node:test";
import assert from "node:assert/strict";
import { gradeBandSchema, organisationReferenceSchema } from "./organisation-reference.schema.js";
import { organisationCatalogues } from "./organisation-reference.catalogue.js";
import { cleanInput, masterDefinition, queryFor } from "../master-registry.js";
const company_id="10000000-0000-4000-8000-000000000001";
const base={company_id,code:"example",name:" Example "};
test("reference schemas require company ownership and normalize codes/names without assigning policies",()=>{
  const parsed=organisationReferenceSchema.parse(base);
  assert.equal(parsed.code,"EXAMPLE");assert.equal(parsed.name,"Example");assert.equal(parsed.status,"draft");
  assert.equal(organisationReferenceSchema.safeParse({...base,company_id:undefined}).success,false);
  const grade=gradeBandSchema.parse(base);
  for(const field of ["level","min_ctc","max_ctc","notice_period_days","probation_months","laptop_eligible","mediclaim_sum_insured"])
    assert.equal(grade[field as keyof typeof grade],undefined);
  assert.equal(gradeBandSchema.parse({...base,laptop_eligible:null}).laptop_eligible,null);
  assert.equal(gradeBandSchema.parse({...base,laptop_eligible:false}).laptop_eligible,false);
});
test("configured policies validate ranges, precision, dates and full-state merged updates",()=>{
  assert.equal(gradeBandSchema.parse({...base,min_ctc:"1000.01",max_ctc:2000.02}).min_ctc,1000.01);
  for(const extra of [{min_ctc:-1},{min_ctc:1.001},{min_ctc:100,max_ctc:99},{level:1.5},
    {laptop_eligible:"false"},{effective_from:"2026-02-02",effective_to:"2026-01-01"}])
    assert.equal(gradeBandSchema.safeParse({...base,...extra}).success,false);
  const definition=masterDefinition("grades");
  assert.throws(()=>cleanInput(definition,{max_ctc:50},{...base,id:company_id,status:"active",min_ctc:"100.00"}));
  assert.equal(gradeBandSchema.parse({...base,leave_entitlement_group:"PENDING_GROUP"}).leave_entitlement_group,"PENDING_GROUP");
});
test("catalogues distinguish grades from bands, have stable identities and never seed financial fields",()=>{
  assert.deepEqual(Object.values(organisationCatalogues).map(items=>items.length),[5,5,13,12,13]);
  assert.deepEqual(organisationCatalogues.grades.map(item=>item.code),Array.from({length:12},(_,i)=>`G${i+1}`));
  assert.ok(organisationCatalogues.bands.every(item=>item.code.startsWith("BAND_")));
  for(const items of Object.values(organisationCatalogues)){
    assert.equal(new Set(items.map(item=>item.code)).size,items.length);
    assert.equal(new Set(items.map(item=>item.name)).size,items.length);
    assert.ok(items.every(item=>Object.keys(item).length===2));
  }
});
test("registry keeps arbitrary identifiers out and supports only each new master's own sorting",()=>{
  for(const key of Object.keys(organisationCatalogues)){
    const definition=masterDefinition(key);
    assert.equal(definition.scope,"company");assert.equal(definition.supportsLogo,undefined);
    assert.equal(queryFor(definition,{sort:"name",company_id}).sort,"name");
    assert.throws(()=>queryFor(definition,{sort:"legal_name"}));
    assert.throws(()=>queryFor(definition,{sort:"__proto__"}));
  }
  assert.throws(()=>masterDefinition("core_grades"));
});
