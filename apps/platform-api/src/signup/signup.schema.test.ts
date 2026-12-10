import test from "node:test";
import assert from "node:assert/strict";
import {
  signupStartSchema,
  verifyOtpSchema,
} from "./signup.schema.js";

test("signup schema requires valid contact details, captcha and strict fields", () => {
  const valid = signupStartSchema.safeParse({
      company_name: "ZefoHR Demo",
      owner_name: "Demo Owner",
      email: "owner@example.test",
      phone: "+919311638356",
      country: "IN",
      company_size: "11-50",
      captcha_token: "captcha-token",
    });
  assert.equal(valid.success, true);
  assert.equal(
    signupStartSchema.safeParse({
        company_name: "Demo",
        owner_name: "Owner",
        email: "owner@example.test",
        phone: "+919311638356",
        company_size: "11-50",
        captcha_token: "captcha-token",
        amount: 1,
    }).success,
    false,
  );
});

test("OTP schema requires a UUID and exactly six digits", () => {
  assert.equal(
    verifyOtpSchema.safeParse({
        signup_request_id: "7d574afd-76ca-44b2-9a63-c3501b96b8ee",
        code: "004218",
    }).success,
    true,
  );
  assert.equal(
    verifyOtpSchema.safeParse({
        signup_request_id: "not-a-uuid",
        code: "12345",
    }).success,
    false,
  );
});
