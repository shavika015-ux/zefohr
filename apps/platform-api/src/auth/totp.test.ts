import assert from "node:assert/strict";
import test from "node:test";
import { decodeBase32, encodeBase32, matchingTotpStep, verifyTotp } from "./totp.js";

test("TOTP uses the authenticator-app SHA-1 format and accepts a narrow clock window", () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  assert.equal(verifyTotp(secret,"287082",59_000),true);
  assert.equal(matchingTotpStep(secret,"287082",59_000),1);
  assert.equal(verifyTotp(secret,"000000",59_000),false);
  assert.equal(verifyTotp(secret,"287082",120_000),false);
});

test("base32 round trips authenticator secret bytes", () => {
  const original = Buffer.from("private-authenticator-secret");
  assert.deepEqual(decodeBase32(encodeBase32(original)),original);
});
