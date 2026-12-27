import test, { after } from "node:test";
import assert from "node:assert/strict";
import { ServiceUnavailableException } from "@nestjs/common";
import { decryptTaxDeclaration, encryptTaxDeclaration } from "./tax-declaration-crypto.js";
import { currentFinancialYear, declarationAccess, parsePortalRules } from "./portal-rules.js";
import { taxDeclarationSaveSchema } from "./tax-declarations.schema.js";

const originalKey = process.env.HRMS_DATA_ENCRYPTION_KEY;
process.env.HRMS_DATA_ENCRYPTION_KEY = "a".repeat(64);
after(() => {
  if(originalKey===undefined)delete process.env.HRMS_DATA_ENCRYPTION_KEY;
  else process.env.HRMS_DATA_ENCRYPTION_KEY=originalKey;
});

test("tax declaration payload is encrypted and decrypts only in its tenant and record context", () => {
  const payload = {
    sections: [{ code: "80C", amount: "150000.00", note: "proof attached" }],
    employee_note: "private employee note",
  };
  const encrypted = encryptTaxDeclaration("tenant-a","declaration-a",payload);
  assert.equal(encrypted.encrypted_payload.toString("utf8").includes("150000"),false);
  assert.deepEqual(
    decryptTaxDeclaration("tenant-a","declaration-a",encrypted),
    payload,
  );
  assert.throws(
    () => decryptTaxDeclaration("tenant-b","declaration-a",encrypted),
    ServiceUnavailableException,
  );
});

test("tax declaration input rejects duplicate sections and invalid year spans", () => {
  const duplicate = taxDeclarationSaveSchema.safeParse({
    financial_year:"2026-27",regime:"old",submit:false,
    sections:[
      {code:"80C",amount:"5000"},
      {code:"80C",amount:"7000"},
    ],
  });
  assert.equal(duplicate.success,false);

  const invalidYear = taxDeclarationSaveSchema.safeParse({
    financial_year:"2026-28",regime:"new",submit:true,sections:[],
  });
  assert.equal(invalidYear.success,false);

  const valid = taxDeclarationSaveSchema.safeParse({
    financial_year:"2026-27",regime:"new",submit:true,
    sections:[{code:"80C",amount:"1000.50"}],
  });
  assert.equal(valid.success,true);
});

test("tax declaration encryption refuses a missing or malformed key", () => {
  process.env.HRMS_DATA_ENCRYPTION_KEY = "bad";
  assert.throws(
    () => encryptTaxDeclaration("tenant-a","declaration-a",{sections:[]}),
    ServiceUnavailableException,
  );
});

test("section codes work as the masters store them, and the new regime needs no amounts", () => {
  const base = { financial_year:"2026-27",submit:true };
  const valid = (value:object) => taxDeclarationSaveSchema.safeParse({ ...base,...value }).success;
  assert.equal(valid({ regime:"old",sections:[{ code:"80c",amount:"150000" },{ code:"hra_rent",amount:"240000" }] }),true);
  assert.equal(valid({ regime:"new",sections:[] }),true);
  assert.equal(valid({ regime:"old",sections:[] }),false);
});

test("portal dates close declarations only in their own year, and never a returned one", () => {
  const rules = parsePortalRules({
    declaration_closes:"2026-12-31",proof_submission:"2027-01-31",regime_change_until:"2026-10-31",
    lock_after_proof:true,default_regime_code:"old_regime",show_payslips:false,
  });
  assert.equal(rules.default_regime,"old");
  assert.equal(rules.show_payslips,false);
  const at = (today:string,status:string|null=null,year="2026-27") => declarationAccess(rules,year,status,today);
  assert.equal(at("2026-12-31").can_declare,true);
  assert.equal(at("2026-12-31").regime_locked,true);
  assert.equal(at("2026-10-31").regime_locked,false);
  assert.equal(at("2027-01-01").can_declare,false);
  assert.match(at("2027-01-01").reason!,/closed on 31 December 2026/);
  assert.equal(at("2027-01-31","approved").can_add_proof,true);
  assert.equal(at("2027-02-01","approved").can_add_proof,false);
  assert.equal(at("2027-02-01","needs_changes").can_declare,true);
  assert.equal(at("2027-04-02",null,"2027-28").can_declare,true);
  assert.equal(at("2027-04-02","draft").can_declare,false);
  const open = parsePortalRules({});
  assert.equal(open.show_payslips,true);
  assert.equal(open.default_regime,"new");
  assert.equal(declarationAccess(open,"2026-27",null,"2026-06-01").can_declare,true);
  const april = parsePortalRules({ declaration_opens_code:"april_first" });
  assert.equal(declarationAccess(april,"2027-28",null,"2027-03-31").can_declare,false);
  assert.equal(currentFinancialYear("2027-03-31"),"2026-27");
  assert.equal(currentFinancialYear("2027-04-01"),"2027-28");
});
