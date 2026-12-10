import assert from "node:assert/strict";
import test from "node:test";
import { hash, verify } from "@node-rs/argon2";
import { passwordMeetsPolicy, passwordOptions } from "./password-policy.js";

test("account bootstrap and password setup share the same password requirements", () => {
  assert.equal(passwordMeetsPolicy("Valid-Owner-Key-872"), true);
  for (const password of ["Short1a", "onlylowercase123", "ONLYUPPERCASE123", "NoNumbersAtAll", "Aa1" + "x".repeat(126)]) {
    assert.equal(passwordMeetsPolicy(password), false);
  }
});

test("the shared Argon2id settings generate verifiable hashes", async () => {
  const value = "Test-Only-Owner-Key-872";
  const encoded = await hash(value, passwordOptions);
  assert.match(encoded, /^\$argon2id\$/);
  assert.equal(await verify(encoded, value, passwordOptions), true);
  assert.equal(await verify(encoded, "Wrong-Test-Password-872", passwordOptions), false);
});
