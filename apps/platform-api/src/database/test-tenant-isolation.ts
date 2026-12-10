import { readFile } from "node:fs/promises";
import { Pool } from "pg";

if (!process.env.TRIAL_DATABASE_URL) {
  throw new Error("TRIAL_DATABASE_URL must be set to test the trial application role.");
}
const pool = new Pool({
  connectionString: process.env.TRIAL_DATABASE_URL,
  max: 1,
  connectionTimeoutMillis: 10_000,
  application_name: "zefohr-trial-isolation-test",
});
try {
  const sql = await readFile(new URL("./tests/tenant-isolation.sql", import.meta.url), "utf8");
  await pool.query(sql);
  console.log("Passed: trial role privileges, missing context, cross-tenant reads/writes and relationships. Fixture writes rolled back.");
} finally {
  await pool.end();
}
