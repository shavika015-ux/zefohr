import { parseArgs } from "node:util";
import { hash } from "@node-rs/argon2";
import { Pool } from "pg";
import { passwordMeetsPolicy, passwordOptions } from "../auth/password-policy.js";

// Operator-only: adds one platform administrator. It never changes an existing account.
const { values } = parseArgs({
  options: { email: { type: "string" }, name: { type: "string", default: "Platform administrator" } },
  strict: true,
});
const email = values.email?.trim().toLowerCase() ?? "";
const password = process.env.PLATFORM_ADMIN_PASSWORD ?? "";
const connectionString = process.env.PARENT_DATABASE_URL;

function stop(code: string): never {
  console.error(code);
  process.exit(1);
}

if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) stop("VALID_EMAIL_REQUIRED");
if (!passwordMeetsPolicy(password)) stop("PASSWORD_MUST_MEET_PLATFORM_POLICY");
if (!connectionString) stop("PARENT_DATABASE_URL_REQUIRED");

const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10_000 });
const client = await pool.connect();
try {
  await client.query("BEGIN");
  const created = await client.query<{ id: string }>(
    `INSERT INTO users(full_name,email,email_normalized,role,status,password_hash,password_changed_at)
     VALUES($1,$2,$2,'platform_admin','active',$3,now())
     ON CONFLICT (email_normalized) DO NOTHING RETURNING id`,
    [values.name, email, await hash(password, passwordOptions)],
  );
  if (!created.rows[0]) {
    await client.query("ROLLBACK");
    console.error("ACCOUNT_ALREADY_EXISTS_NO_CHANGES_MADE");
    process.exitCode = 1;
  } else {
    await client.query(
      `INSERT INTO audit_log(actor_user_id,action,entity,entity_id,after_value)
       VALUES($1,'platform_admin.bootstrap','user',$2,'{"source":"operator_cli","role":"platform_admin"}')`,
      [created.rows[0].id, created.rows[0].id],
    );
    await client.query("COMMIT");
    console.log("PLATFORM_ADMIN_CREATED");
  }
} catch (error) {
  await client.query("ROLLBACK");
  console.error("PLATFORM_ADMIN_CREATION_FAILED", (error as { code?: string }).code ?? "UNKNOWN");
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
