import assert from "node:assert/strict";
import test from "node:test";
import { decryptEmployeeIdentifiers, encryptEmployeeIdentifiers } from "./employee-sensitive-crypto.js";

test("employee government identifiers are encrypted and bound to one employee and tenant", () => {
  const original = process.env.HRMS_DATA_ENCRYPTION_KEY;
  process.env.HRMS_DATA_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  try {
    const tenant = "10000000-0000-4000-8000-000000000001";
    const employee = "20000000-0000-4000-8000-000000000001";
    const identifiers = { pan: "ABCDE1234F", aadhaar: "123456789012" };
    const encrypted = encryptEmployeeIdentifiers(tenant, employee, identifiers);
    assert.notEqual(encrypted.ciphertext, JSON.stringify(identifiers));
    assert.deepEqual(decryptEmployeeIdentifiers(tenant, employee, encrypted), identifiers);
    assert.throws(() => decryptEmployeeIdentifiers("10000000-0000-4000-8000-000000000002", employee, encrypted));
    assert.throws(() => decryptEmployeeIdentifiers(tenant, "20000000-0000-4000-8000-000000000002", encrypted));
  } finally {
    if (original === undefined) delete process.env.HRMS_DATA_ENCRYPTION_KEY;
    else process.env.HRMS_DATA_ENCRYPTION_KEY = original;
  }
});
