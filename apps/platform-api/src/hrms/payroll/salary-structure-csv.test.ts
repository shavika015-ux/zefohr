import assert from "node:assert/strict";
import test from "node:test";
import {
  encodeCsvRow,parseSalaryStructureCsv,protectSpreadsheetText,restoreSpreadsheetText,salaryStructureCsvHeaders,
} from "./salary-structure-csv.js";

test("salary CSV parser preserves quoted commas, quotes, multiline descriptions, and row numbers",()=>{
  const header=encodeCsvRow(salaryStructureCsvHeaders);
  const values=salaryStructureCsvHeaders.map(name=>name==="description"?'A "quoted", note\non two lines':"");
  const parsed=parseSalaryStructureCsv(`${header}\r\n${encodeCsvRow(values)}\r\n`);
  assert.deepEqual(parsed.errors,[]);
  assert.equal(parsed.rows.length,2);
  assert.deepEqual(parsed.rows[1],{row:2,values});
});

test("salary CSV parser reports malformed quoting rather than accepting a partial row",()=>{
  const parsed=parseSalaryStructureCsv('template_code,template_name\n"broken,row');
  assert.equal(parsed.rows.length,1);
  assert.deepEqual(parsed.errors,[{row:2,message:"A quoted CSV value was not closed."}]);
});

test("spreadsheet text is protected in exports and restored for round trips",()=>{
  const protectedValue=protectSpreadsheetText("=1+1");
  assert.equal(protectedValue,"'=1+1");
  assert.equal(restoreSpreadsheetText(protectedValue),"=1+1");
  assert.equal(restoreSpreadsheetText(protectSpreadsheetText("  =1+1")),"  =1+1");
  assert.equal(protectSpreadsheetText("G5 Standard"),"G5 Standard");
});

