import test from "node:test";
import assert from "node:assert/strict";
import { loginSchema, mfaLoginSchema, mfaRecoveryCodesSchema } from "./auth.schema.js";
import { resolveUniqueEmployeeLoginUser } from "./auth.service.js";

test("login accepts email, employee ID, and legacy email request bodies", () => {
  assert.equal(loginSchema.safeParse({ identifier: "person@example.com", password: "Password1!" }).success, true);
  assert.equal(loginSchema.safeParse({ identifier: "EMP001", password: "Password1!" }).success, true);
  assert.equal(loginSchema.safeParse({ email: "person@example.com", password: "Password1!" }).success, true);
});

test("login rejects malformed identifiers and multiple identifier fields", () => {
  assert.equal(loginSchema.safeParse({ identifier: "!", password: "Password1!" }).success, false);
  assert.equal(loginSchema.safeParse({
    identifier: "EMP001",
    email: "person@example.com",
    password: "Password1!",
  }).success, false);
});

test("employee ID login rejects ambiguous codes shared by different workspaces", () => {
  const matches = [{ email: "one@example.com" }, { email: "two@example.com" }];
  assert.equal(resolveUniqueEmployeeLoginUser(matches), undefined);
  assert.deepEqual(resolveUniqueEmployeeLoginUser([matches[0]]), matches[0]);
});

test("MFA login accepts authenticator and single-use recovery code formats", () => {
  const challenge = "a".repeat(48);
  assert.equal(mfaLoginSchema.safeParse({ challenge_token: challenge, code: "123456" }).success, true);
  assert.equal(mfaLoginSchema.safeParse({
    challenge_token: challenge,
    code: "A1B2C3D4-E5F60718-192A3B4C-5D6E7F80",
  }).success, true);
  assert.equal(mfaLoginSchema.safeParse({ challenge_token: challenge, code: "not-a-code" }).success, false);
});

test("recovery-code rotation requires a current password and a valid verification code", () => {
  assert.equal(mfaRecoveryCodesSchema.safeParse({
    current_password: "CurrentPassword123",
    code: "A1B2C3D4E5F60718192A3B4C5D6E7F80",
  }).success, true);
  assert.equal(mfaRecoveryCodesSchema.safeParse({
    current_password: "CurrentPassword123",
    code: "123",
  }).success, false);
});
