import assert from "node:assert/strict";
import test from "node:test";
import { decryptCompanySetupSecret, encryptCompanySetupSecret } from "./company-setup-sensitive-crypto.js";

test("company setup personal identifiers encrypt with tenant and field context", () => {
  const oldKey = process.env.HRMS_DATA_ENCRYPTION_KEY;
  process.env.HRMS_DATA_ENCRYPTION_KEY = "ab".repeat(32);
  try {
    const encrypted = encryptCompanySetupSecret("tenant-a", "responsible_person_pan", "ABCDE1234F");
    assert.equal(encrypted.ciphertext.includes("ABCDE1234F"), false);
    assert.equal(decryptCompanySetupSecret("tenant-a", "responsible_person_pan", {
      encrypted_data: encrypted.ciphertext,
      encryption_nonce: encrypted.nonce,
      encryption_tag: encrypted.tag,
      encryption_key_id: encrypted.key_id,
    }), "ABCDE1234F");
    assert.throws(() => decryptCompanySetupSecret("tenant-b", "responsible_person_pan", {
        encrypted_data: encrypted.ciphertext,
        encryption_nonce: encrypted.nonce,
        encryption_tag: encrypted.tag,
        encryption_key_id: encrypted.key_id,
      }));
  } finally {
    if (oldKey === undefined) delete process.env.HRMS_DATA_ENCRYPTION_KEY;
    else process.env.HRMS_DATA_ENCRYPTION_KEY = oldKey;
  }
});
