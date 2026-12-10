import test, { after } from "node:test";
import assert from "node:assert/strict";
import { ServiceUnavailableException } from "@nestjs/common";
import { decryptTaxDeclaration, encryptTaxDeclaration } from "./tax-declaration-crypto.js";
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
