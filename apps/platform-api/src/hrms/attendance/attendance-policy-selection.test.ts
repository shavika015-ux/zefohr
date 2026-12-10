import assert from "node:assert/strict";
import test from "node:test";
import {
  isAmbiguousPolicyScope,
  policyScopesOverlap,
  selectPolicyForEmployee,
} from "./attendance-policy-selection.js";

const employee = {
  employment_type: "full_time",
  grade_id: "grade-a",
  location_id: "location-a",
};

test("selects the more specific matching attendance policy over a broad default", () => {
  const result = selectPolicyForEmployee([
    { id: "default", employee_types: [], grade_ids: [], location_ids: [] },
    { id: "location", employee_types: [], grade_ids: [], location_ids: ["location-a"] },
  ],employee);
  assert.equal(result.policy?.id,"location");
  assert.equal(result.ambiguous,false);
});

test("flags equally specific overlapping policies instead of choosing arbitrarily", () => {
  const result = selectPolicyForEmployee([
    { id: "employment", employee_types: ["full_time"], grade_ids: [], location_ids: [] },
    { id: "grade", employee_types: [], grade_ids: ["grade-a"], location_ids: [] },
  ],employee);
  assert.equal(result.policy,null);
  assert.equal(result.ambiguous,true);
});

test("does not match a policy when one selected scope dimension differs", () => {
  const result = selectPolicyForEmployee([
    { id: "other-location", employee_types: [], grade_ids: [], location_ids: ["location-b"] },
  ],employee);
  assert.equal(result.policy,null);
  assert.equal(result.ambiguous,false);
});

test("scope overlap requires every constrained dimension to intersect", () => {
  const left = { id: "left", employee_types: ["full_time"], grade_ids: [], location_ids: ["location-a"] };
  const right = { id: "right", employee_types: ["full_time"], grade_ids: ["grade-b"], location_ids: ["location-a"] };
  assert.equal(policyScopesOverlap(left,right),true);
  assert.equal(isAmbiguousPolicyScope(left,right),false);
  assert.equal(policyScopesOverlap(left,{ ...right,location_ids:["location-b"] }),false);
});
