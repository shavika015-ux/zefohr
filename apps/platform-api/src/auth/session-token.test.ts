import test from "node:test";
import assert from "node:assert/strict";
import { createAccessToken, matchesCredentialVersion, verifyAccessToken } from "./session-token.js";
import { cookieValue } from "./auth.guard.js";

test("access tokens bind the user and tenant and expire after fifteen minutes", () => {
  process.env.JWT_SIGNING_SECRET = "test-signing-key-012345678901234567890123456789";
  const token = createAccessToken({
    userId: "user-test",
    tenantId: "tenant-test",
    role: "employee",
    now: 1_800_000_000,
  });
  assert.equal(verifyAccessToken(token, 1_800_000_030)?.tenant_id, "tenant-test");
  assert.equal(verifyAccessToken(token, 1_800_000_030)?.sub, "user-test");
  assert.equal(verifyAccessToken(token, 1_800_000_900), null);
  assert.equal(verifyAccessToken(token, 1_799_999_000), null);
});

test("access token rejects changed signatures and malformed values", () => {
  process.env.JWT_SIGNING_SECRET = "test-signing-key-012345678901234567890123456789";
  const token = createAccessToken({
    userId: "user-test", tenantId: null, role: "employee", now: 1_800_000_000,
  });
  const [header, payload] = token.split(".");
  assert.equal(verifyAccessToken(`${header}.${payload}.invalid`, 1_800_000_030), null);
  assert.equal(verifyAccessToken("malformed"), null);
});

test("malformed cookie encoding fails closed", () => {
  assert.equal(cookieValue("ph_access=%INVALID;", "ph_access"), undefined);
  assert.equal(cookieValue("other=test; ph_access=token-value", "ph_access"), "token-value");
});

test("credential versions invalidate sessions even for resets within the same second", () => {
  process.env.JWT_SIGNING_SECRET = "test-signing-key-012345678901234567890123456789";
  const token = createAccessToken({
    userId: "user-test", tenantId: "tenant-test", role: "owner",
    credentialVersion: "1800000000123456", now: 1_800_000_000,
  });
  const claims = verifyAccessToken(token, 1_800_000_001)!;
  assert.equal(matchesCredentialVersion(claims, "1800000000123456"), true);
  assert.equal(matchesCredentialVersion(claims, "1800000000123457"), false);
});

test("legacy access tokens without a credential version cannot authorize a session", () => {
  process.env.JWT_SIGNING_SECRET = "test-signing-key-012345678901234567890123456789";
  const token = createAccessToken({ userId: "user-test", tenantId: null, role: "owner", now: 1_800_000_000 });
  const claims = verifyAccessToken(token, 1_800_000_001)!;
  assert.equal(matchesCredentialVersion(claims, "1800000000123456"), false);
});
