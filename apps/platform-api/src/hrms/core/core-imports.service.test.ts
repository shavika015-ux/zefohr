import assert from "node:assert/strict";
import test from "node:test";
import { CoreImportsService } from "./core-imports.service.js";
import { parseMasterFile } from "../master-files.js";

const user = {
  id: "user-1",
  tenantId: "tenant-1",
  role: "hr_admin",
  fullName: "HR Admin",
  permissionCodes: ["hrms.masters.import", "hrms.masters.create"],
};
const csv = (value: string) => Buffer.from(value, "utf8");

function makeService(overrides: {
  createDepartment?: (...args: unknown[]) => Promise<unknown>;
  createDesignation?: (...args: unknown[]) => Promise<unknown>;
  createEmployee?: (...args: unknown[]) => Promise<unknown>;
  createLocation?: (...args: unknown[]) => Promise<unknown>;
} = {}) {
  const core = {
    createDepartment: overrides.createDepartment ?? (async () => ({})),
    createDesignation: overrides.createDesignation ?? (async () => ({})),
    createEmployee: overrides.createEmployee ?? (async () => ({})),
  };
  const locationExtensions = { create: overrides.createLocation ?? (async () => ({})) };
  return new CoreImportsService(core as never, locationExtensions as never);
}

test("Core master templates offer CSV headers and Excel field guides", async () => {
  const service = makeService();
  const csvTemplate = await service.template("departments", "csv");
  assert.match(csvTemplate.name, /departments-template\.csv$/);
  assert.match(csvTemplate.bytes.toString("utf8"), /^"name","code","parent_id"/);

  const excelTemplate = await service.template("locations", "xlsx");
  const parsed = await parseMasterFile(excelTemplate.bytes, excelTemplate.name);
  assert.deepEqual(parsed.headers.slice(0, 5), ["name", "city", "state", "country_code", "timezone"]);
  assert.equal(parsed.rows.length, 0);
});

test("department preview marks missing fields and duplicate codes without writing", async () => {
  const service = makeService();
  const file = csv("name,code\nPeople,HR\nOperations,HR\n,FIN\n");
  const preview = await service.preview("departments", file, "departments.csv");
  assert.equal(preview.total, 3);
  assert.equal(preview.valid, false);
  assert.deepEqual(preview.rows[0]?.errors, []);
  assert.ok(preview.rows[1]?.errors.some(error => error.includes("Duplicates row 2")));
  assert.ok(preview.rows[2]?.errors.some(error => error.includes("name")));
});

test("employee preview requires email and does not accept sensitive or unknown columns", async () => {
  const service = makeService();
  const missingEmail = await service.preview(
    "employees",
    csv("employee_code,full_name,work_email,employment_type\nE-1,Alex,,full_time\n"),
    "employees.csv",
  );
  assert.equal(missingEmail.valid, false);
  assert.ok(missingEmail.rows[0]?.errors.some(error => error.includes("work_email")));

  await assert.rejects(
    service.preview("employees", csv("employee_code,full_name,work_email,employment_type,pan\nE-1,Alex,a@example.test,full_time,AABCDE1234F\n"), "employees.csv"),
    /Unsupported column/,
  );
});

test("designation and work-location imports validate their optional field types", async () => {
  const service = makeService();
  const designation = await service.preview(
    "designations",
    csv("name,level,is_managerial\nOperations Lead,L4,false\n"),
    "designations.csv",
  );
  assert.equal(designation.valid, true);
  assert.equal(designation.rows[0]?.payload?.is_managerial, false);

  const location = await service.preview(
    "locations",
    csv("name,country_code,timezone,is_head_office,latitude,longitude\nNoida Office,IN,Asia/Kolkata,false,28.53,77.39\n"),
    "locations.csv",
  );
  assert.equal(location.valid, true);
  assert.equal(location.rows[0]?.payload?.is_head_office, false);
  assert.equal(location.rows[0]?.payload?.latitude, 28.53);
});

test("commit rejects a changed file and leaves all rows untouched", async () => {
  let writes = 0;
  const service = makeService({ createDepartment: async () => { writes++; return {}; } });
  const file = csv("name,code\nPeople,HR\n");
  await assert.rejects(service.commit("departments", file, "departments.csv", "0".repeat(64), user, "127.0.0.1"), /file changed after preview/);
  assert.equal(writes, 0);
});

test("master import additionally requires master-create permission", async () => {
  let writes = 0;
  const service = makeService({ createDepartment: async () => { writes++; return {}; } });
  const file = csv("name,code\nPeople,HR\n");
  const preview = await service.preview("departments", file, "departments.csv");
  await assert.rejects(
    service.commit("departments", file, "departments.csv", preview.digest, { ...user, permissionCodes: ["hrms.masters.import"] }, "127.0.0.1"),
    /master-create permission/,
  );
  assert.equal(writes, 0);
});

test("commit uses normal create flows and reports row-level conflicts", async () => {
  let writes = 0;
  const service = makeService({
    createDepartment: async (_user, input) => {
      writes++;
      if ((input as { code: string }).code === "OPS") throw new Error("A matching code already exists.");
      return {};
    },
  });
  const file = csv("name,code\nPeople,HR\nOperations,OPS\n");
  const preview = await service.preview("departments", file, "departments.csv");
  const result = await service.commit("departments", file, "departments.csv", preview.digest, user, "127.0.0.1");
  assert.equal(writes, 2);
  assert.equal(result.imported, 1);
  assert.deepEqual(result.rows, [
    { row: 2, status: "created" },
    { row: 3, status: "failed", message: "A matching code already exists." },
  ]);
});
