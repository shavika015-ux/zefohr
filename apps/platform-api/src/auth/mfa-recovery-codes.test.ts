import test from "node:test";
import assert from "node:assert/strict";
import {
  generateMfaRecoveryCodes,
  hashMfaRecoveryCode,
  normalizeMfaRecoveryCode,
} from "./mfa-recovery-codes.js";

test("recovery codes are unique, formatted, and normalize consistently", () => {
  const codes = generateMfaRecoveryCodes();
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  assert.ok(codes.every((code) => /^(?:[A-F0-9]{8}-){3}[A-F0-9]{8}$/.test(code)));
  assert.equal(normalizeMfaRecoveryCode(codes[0]), codes[0].replace(/-/g, ""));
  assert.equal(normalizeMfaRecoveryCode(codes[0].replace(/-/g, "").toLowerCase()), codes[0].replace(/-/g, ""));
  assert.equal(normalizeMfaRecoveryCode("not-a-recovery-code"), null);
});

test("recovery code hashes are keyed and do not expose the original code", (context) => {
  const previousSecret = process.env.OTP_HMAC_SECRET;
  process.env.OTP_HMAC_SECRET = "test-only-otp-hmac-secret-at-least-32-bytes";
  context.after(() => {
    if (previousSecret === undefined) delete process.env.OTP_HMAC_SECRET;
    else process.env.OTP_HMAC_SECRET = previousSecret;
  });

  const code = "A1B2C3D4-E5F60718-192A3B4C-5D6E7F80";
  const hash = hashMfaRecoveryCode(code);
  assert.ok(hash);
  assert.equal(hash?.length, 32);
  assert.deepEqual(hashMfaRecoveryCode(code.toLowerCase().replace(/-/g, "")), hash);
  assert.notEqual(hash?.toString("hex"), code.replace(/-/g, ""));
});
