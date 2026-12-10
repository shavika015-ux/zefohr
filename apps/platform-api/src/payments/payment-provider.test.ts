import test from "node:test";
import assert from "node:assert/strict";
import { MockPaymentProvider, RazorpayProvider } from "./payment-provider.js";
import { confirmCheckoutSchema, createCheckoutSchema } from "./checkout.schema.js";
import { calculateCheckoutAmounts } from "./checkout-amount.js";

test("mock checkout verifies its own order and supports explicit failures", async () => {
  process.env.NODE_ENV = "test";
  const provider = new MockPaymentProvider();
  const order = await provider.createOrder("PAY-2026-000001", 10000, "INR");
  assert.equal(order.testMode, true);
  assert.equal((await provider.verifyPayment(order.orderId, order.orderId, "success")).success, true);
  assert.equal((await provider.verifyPayment(order.orderId, order.orderId, "failure")).success, false);
  assert.equal((await provider.verifyPayment("wrong-order", order.orderId, "success")).success, false);
});

test("mock checkout refuses production without explicit opt-in", async () => {
  process.env.NODE_ENV = "production";
  process.env.ALLOW_MOCK_PAYMENTS = "false";
  const provider = new MockPaymentProvider();
  try {
    await assert.rejects(() => provider.createOrder("PAY-2026-000001", 10000, "INR"));
    await assert.rejects(() => provider.verifyPayment("mock_test", "mock_test", "success"));
  } finally {
    process.env.NODE_ENV = "test";
  }
});

test("checkout rejects client-supplied prices and requires an explicit simulation result", () => {
  assert.equal(createCheckoutSchema.safeParse({
    plan_code: "platinum", amount_minor: 1,
  }).success, false);
  assert.equal(createCheckoutSchema.safeParse({
    plan_code: "platinum",
    employee_count: 10,
  }).success, true);
  assert.equal(confirmCheckoutSchema.safeParse({
    payment_id: "PAY-2026-000001", provider_order_id: "mock_12345678",
  }).success, false);
  assert.equal(confirmCheckoutSchema.safeParse({
    payment_id: "TEST-PAY-2026-000001", provider_order_id: "mock_12345678",
    simulate_result: "success",
  }).success, true);
});

test("mock checkout totals use server plan prices, tax basis points, and safe minor units", () => {
  assert.deepEqual(calculateCheckoutAmounts("10000", 1800), {
    amountMinor: 10000, taxMinor: 1800, totalMinor: 11800,
  });
  assert.deepEqual(calculateCheckoutAmounts("4900", 0, 3), {
    amountMinor: 14700, taxMinor: 0, totalMinor: 14700,
  });
  assert.deepEqual(calculateCheckoutAmounts("46800", 0, 3), {
    amountMinor: 140400, taxMinor: 0, totalMinor: 140400,
  });
  assert.deepEqual(calculateCheckoutAmounts("1", 5000), {
    amountMinor: 1, taxMinor: 1, totalMinor: 2,
  });
  assert.throws(() => calculateCheckoutAmounts("9007199254740992", 0));
  assert.throws(() => calculateCheckoutAmounts("100", 10001));
  assert.throws(() => calculateCheckoutAmounts("100", 0, 0));
});

test("paid checkout requires a valid employee count", () => {
  assert.equal(createCheckoutSchema.safeParse({
    plan_code: "starter",
    billing_period: "monthly",
    employee_count: 10,
  }).success, true);
  assert.equal(createCheckoutSchema.safeParse({
    plan_code: "starter",
    billing_period: "monthly",
  }).success, false);
  assert.equal(createCheckoutSchema.safeParse({
    plan_code: "starter",
    billing_period: "monthly",
    employee_count: 0,
  }).success, false);
});

test("Razorpay skeleton never pretends a real payment completed", async () => {
  await assert.rejects(() => new RazorpayProvider().createOrder());
  await assert.rejects(() => new RazorpayProvider().verifyPayment());
});
