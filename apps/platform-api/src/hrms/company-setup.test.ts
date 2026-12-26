import assert from "node:assert/strict";
import test from "node:test";
import { parseSetupData, parseSetupStep } from "./company-setup.schema.js";

test("company setup settings accept known steps and plain values only", () => {
  assert.equal(parseSetupStep("pay-cycle"), "pay-cycle");
  assert.equal(parseSetupStep("../other"), null);
  assert.deepEqual(parseSetupData({ data: { pay_day: "Last working day", days: ["MON"], rows: [{ state: "KA" }] } }),
    { pay_day: "Last working day", days: ["MON"], rows: [{ state: "KA" }] });
  assert.equal(parseSetupData({ data: { nested: { a: { b: { c: 1 } } } } }), null);
  assert.equal(parseSetupData({ data: {}, extra: true }), null);
});

test("company setup settings never store personal identifiers", () => {
  assert.equal(parseSetupData({ data: { responsible_pan: "ABCDE1234F" } }), null);
  assert.equal(parseSetupData({ data: { aadhaar: "1" } }), null);
});
