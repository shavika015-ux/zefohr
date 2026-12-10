import test from "node:test";
import assert from "node:assert/strict";
import { loginSchema } from "./auth.schema.js";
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
