import test from "node:test";
import assert from "node:assert/strict";
import { ConflictException } from "@nestjs/common";
import type { PlatformDatabase } from "../../database/platform-database.js";
import type { SeatService } from "../../security/seat.service.js";
import { EmployeeLoginProvisioningService } from "./employee-login-provisioning.service.js";

const actor = { id: "owner-user-id", tenantId: "tenant-id" };
const employee = { employee_code: "E-1", full_name: "New Employee", work_email: "New.Employee@example.com" };

test("employee creation provisions a pending login with the employee role and no password or email", async () => {
  const statements: Array<{ sql: string; params: unknown[] }> = [];
  let seatsChecked = 0;
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      statements.push({ sql, params });
      if (sql.includes("SELECT account_id,name FROM tenants")) {
        return { rows: [{ account_id: "account-id", name: "Trial Workspace" }], rowCount: 1 };
      }
      if (sql.includes("information_schema.columns")) {
        return { rows: [{ ready: true }], rowCount: 1 };
      }
      if (sql.includes("SELECT 1 FROM users WHERE email_normalized")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("upper(employee_code)")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("INSERT INTO users(")) {
        return { rows: [{ id: "new-user-id" }], rowCount: 1 };
      }
      if (sql.includes("SELECT id FROM tenant_roles")) {
        return { rows: [{ id: "employee-role-id" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
  };
  const database = {
    transaction: async (work: (connection: typeof client) => Promise<unknown>) => work(client),
  } as unknown as PlatformDatabase;
  const seats = {
    assertCanAdd: async () => { seatsChecked++; },
  } as unknown as SeatService;

  const result = await new EmployeeLoginProvisioningService(database, seats)
    .createPendingEmployeeLogin(actor, employee, "");

  assert.deepEqual(result, {
    email: employee.work_email,
    role: "employee",
    status: "pending",
    has_password: false,
    setup_invitation_sent: false,
  });
  assert.equal(seatsChecked, 1);
  const insert = statements.find(({ sql }) => sql.includes("INSERT INTO users("));
  assert.ok(insert);
  assert.match(insert.sql, /employee_code/);
  assert.deepEqual(insert.params, [
    "account-id",
    "tenant-id",
    employee.full_name,
    employee.work_email,
    employee.work_email.toLowerCase(),
    "E-1",
  ]);
  assert.match(insert.sql, /'employee','pending'/);
  assert.doesNotMatch(insert.sql, /password_hash/);
  assert.ok(statements.some(({ sql }) => sql.includes("hrms.employee.login_created")));
});

test("a work email already used by any account prevents duplicate employee login creation", async () => {
  let userInserted = false;
  let seatsChecked = false;
  const client = {
    query: async (sql: string) => {
      if (sql.includes("SELECT account_id,name FROM tenants")) {
        return { rows: [{ account_id: "account-id", name: "Trial Workspace" }], rowCount: 1 };
      }
      if (sql.includes("SELECT 1 FROM users WHERE email_normalized")) {
        return { rows: [{ id: "existing-user-id" }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO users(")) userInserted = true;
      return { rows: [], rowCount: 0 };
    },
  };
  const database = {
    transaction: async (work: (connection: typeof client) => Promise<unknown>) => work(client),
  } as unknown as PlatformDatabase;
  const seats = {
    assertCanAdd: async () => { seatsChecked = true; },
  } as unknown as SeatService;

  await assert.rejects(
    () => new EmployeeLoginProvisioningService(database, seats)
      .createPendingEmployeeLogin(actor, employee, ""),
    ConflictException,
  );
  assert.equal(userInserted, false);
  assert.equal(seatsChecked, false);
});

test("employee edits sync the linked login email and invalidate its pending setup link", async () => {
  const statements: Array<{ sql: string; params: unknown[] }> = [];
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      statements.push({ sql, params });
      if (sql.includes("information_schema.columns")) {
        return { rows: [{ ready: true }], rowCount: 1 };
      }
      if (sql.includes("SELECT id,status,email,email_normalized,full_name,employee_code FROM users")) {
        return {
          rows: [{
            id: "employee-user-id",
            status: "pending",
            email: "old@example.test",
            email_normalized: "old@example.test",
            full_name: "Aarav Sharma",
            employee_code: "E-1",
          }],
          rowCount: 1,
        };
      }
      if (sql.includes("SELECT 1 FROM users WHERE email_normalized")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("UPDATE users SET")) {
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
  };
  const database = {
    transaction: async (work: (connection: typeof client) => Promise<unknown>) => work(client),
  } as unknown as PlatformDatabase;
  const service = new EmployeeLoginProvisioningService(database, {} as SeatService);

  await service.syncEmployeeLoginIdentity(
    actor,
    { employee_code: "E-1", full_name: "Aarav Sharma", work_email: "new@example.test" },
    { employee_code: "E-1", full_name: "Aarav Sharma", work_email: "new@example.test" },
  );

  const update = statements.find(({ sql }) => sql.includes("UPDATE users SET"));
  assert.ok(update);
  assert.equal(update.params[0], "employee-user-id");
  assert.equal(update.params[2], "new@example.test");
  assert.equal(update.params[3], "new@example.test");
  assert.equal(update.params[5], "E-1");
  assert.equal(update.params[6], "tenant-id");
  assert.ok(statements.some(({ sql }) => sql.includes("upper(employee_code)=upper($3)")));
  assert.ok(statements.some(({ sql, params }) =>
    sql.includes("UPDATE otp_codes") && params[0] === "employee-user-id"));
  assert.ok(statements.some(({ sql }) => sql.includes("hrms.employee.login_updated")));
});

test("employee login email changes reject an address used by another account", async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const database = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("information_schema.columns")) {
        return { rows: [{ ready: true }], rowCount: 1 };
      }
      if (sql.includes("SELECT id FROM users")) {
        return { rows: [{ id: "employee-user-id" }], rowCount: 1 };
      }
      return { rows: [{ id: "other-user-id" }], rowCount: 1 };
    },
  } as unknown as PlatformDatabase;
  const service = new EmployeeLoginProvisioningService(database, {} as SeatService);

  await assert.rejects(
    () => service.assertWorkEmailAvailable(actor, "old@example.test", "taken@example.test", "E-1"),
    (error: unknown) => error instanceof ConflictException &&
      error.message.includes("already belongs to another login account"),
  );
  assert.equal(queries.length, 3);
});
