import assert from "node:assert/strict";
import test from "node:test";
import { leaveTypeAppliesToEmployee } from "./leave-policy-scope.js";

const employee={
  employment_type:"full_time",
  grade_id:"20000000-0000-4000-8000-000000000001",
  location_id:"30000000-0000-4000-8000-000000000001",
};

test("an empty leave scope applies to every employee",()=>{
  assert.equal(leaveTypeAppliesToEmployee({
    employee_types:[],grade_ids:[],location_ids:[],
  },employee),true);
});

test("leave eligibility combines restrictions across employee type, grade, and location",()=>{
  assert.equal(leaveTypeAppliesToEmployee({
    employee_types:["full_time"],grade_ids:[employee.grade_id],location_ids:[employee.location_id!],
  },employee),true);
  assert.equal(leaveTypeAppliesToEmployee({
    employee_types:["contractor"],grade_ids:[],location_ids:[],
  },employee),false);
  assert.equal(leaveTypeAppliesToEmployee({
    employee_types:[],grade_ids:["40000000-0000-4000-8000-000000000001"],location_ids:[],
  },employee),false);
  assert.equal(leaveTypeAppliesToEmployee({
    employee_types:[],grade_ids:[],location_ids:["50000000-0000-4000-8000-000000000001"],
  },employee),false);
});

test("a required grade or location does not match an unassigned employee",()=>{
  assert.equal(leaveTypeAppliesToEmployee({
    employee_types:[],grade_ids:[employee.grade_id],location_ids:[],
  },{...employee,grade_id:null}),false);
  assert.equal(leaveTypeAppliesToEmployee({
    employee_types:[],grade_ids:[],location_ids:[employee.location_id!],
  },{...employee,location_id:null}),false);
});
