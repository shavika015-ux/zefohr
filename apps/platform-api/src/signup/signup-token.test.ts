import test from "node:test";
import assert from "node:assert/strict";
import {
  createSignupToken,
  verifySignupToken,
} from "./signup-token.js";

test("signup token binds a one-day token to one signup request", () => {
  process.env.JWT_SIGNING_SECRET = "unit-test-signing-secret-0123456789-abcdef";
  const token = createSignupToken(
    "7d574afd-76ca-44b2-9a63-c3501b96b8ee",
    1_800_000_000,
  );
  assert.deepEqual(verifySignupToken(token, 1_800_000_100), {
      purpose: "signup",
      signupRequestId: "7d574afd-76ca-44b2-9a63-c3501b96b8ee",
      issuedAt: 1_800_000_000,
      expiresAt: 1_800_086_400,
  });
});

test("signup token rejects expiration and signature tampering", () => {
  process.env.JWT_SIGNING_SECRET = "unit-test-signing-secret-0123456789-abcdef";
  const token = createSignupToken(
    "7d574afd-76ca-44b2-9a63-c3501b96b8ee",
    1_800_000_000,
  );
  assert.equal(verifySignupToken(token, 1_800_086_401), null);
  const tampered = `${token.slice(0, -1)}${token.endsWith("a") ? "b" : "a"}`;
  assert.equal(verifySignupToken(tampered, 1_800_000_100), null);
});
