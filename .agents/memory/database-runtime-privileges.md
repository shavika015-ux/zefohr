---
name: Database runtime privileges
description: Keep application roles unprivileged and bootstrap the job queue separately.
---

Keep runtime connections separate from migration-owner connections. A trial
runtime role must neither own nor inherit ownership of tenant tables and must
not have RLS bypass or role/database creation privileges.

**Why:** The additive platform relies on forced row-level security for shared
trials. An elevated role or inherited ownership would undermine its isolation
and permit schema changes outside the application's controls.

**How to apply:** Check effective owner membership as well as role flags before
accepting a runtime role, including during migrations and tenant provisioning.

Bootstrap or upgrade the job queue explicitly within its dedicated schema;
do not grant database-wide CREATE to the running application.

**Why:** PostgreSQL checks database CREATE permission for CREATE SCHEMA IF NOT
EXISTS even when the schema already exists. The queue library's initial
construction includes that statement, which otherwise encourages over-granting.

**How to apply:** Pre-create the queue schema for its runtime role, initialize
only objects inside it, and keep automatic queue migrations off during API and
worker startup.

Treat a Secrets confirmation as proof of storage, not of valid configuration.

**Why:** A stored database value can be malformed or use an elevated migration
role. Independently named security keys can also accidentally share a value.

**How to apply:** Before restarting services after credential changes, validate
URL format, actual database identity and role privileges, and security-key length
and separation. Report only pass/fail results or key names; do not print values
or raw URL-parsing errors, which can include the input.

The user confirmed that the existing Platform API control-plane database is
production-only. Keep it separate from the website and development databases.

**Why:** The production API must not mix live tenant/module records with website
CMS data or development tenant data.

**How to apply:** Use the existing production control-plane database for
`PARENT_DATABASE_URL`; do not substitute the website or development database.

Neon's migration preview splits SQL at every semicolon, including semicolons
inside procedural blocks. Its preview also does not run application-specific
post-migration grants performed by this project's migration runner.

**Why:** A temporary-branch preview can validate the table and RLS DDL while the
primary application role still lacks access to the new tables.

**How to apply:** For Neon previews, use equivalent simple statements on the
temporary branch, inspect forced RLS and policies there, then ensure the primary
branch receives the narrowly scoped runtime grants and passes the tenant-isolation
test before treating the feature as ready.

For approved operator-side application, Neon's SQL transaction tool accepts an
array of whole SQL statements, including intact dollar-quoted procedural blocks.

**Why:** Keeping a procedural block intact avoids the preview splitter limitation,
and a single transaction can apply schema and narrow runtime grants atomically.

**How to apply:** Match the connected endpoint and database to the intended runtime
target before writing. Preserve quoted strings/comments/dollar-quoted bodies when
splitting migration files; never split at every semicolon or elevate the runtime
role as a workaround for a refused migration connection.

The trial migration URL can be denied database access even when the runtime URL
works. Do not use the runtime role for schema changes; use the connected Neon
owner transaction for the specifically approved migration, then verify the
runtime role's access and tenant isolation.

**Why:** On 2026-11-20, the trial runtime role connected successfully while the
migration URL was denied connection to the trial database.

**How to apply:** Check the migration and runtime connections independently. If
the migration credential cannot connect, stop the app migration runner and use
the approved Neon transaction path against the exact database, preserving the
migration record and checking tenant isolation afterward.

Await queries serially when they share one `TenantDbService` transaction client.

**Why:** node-postgres warns when `client.query()` calls overlap on a single
connection, and its current queued behavior is deprecated.

**How to apply:** Do not use `Promise.all` for multiple queries on the same
transaction client. Use separate connections only when the work truly needs
parallel execution outside one transaction.

The Neon project named "development" holds a single branch, and the shared
(unsuffixed) database secrets point at it. It is not an isolated sandbox.

**Why:** Migrations applied there were wrongly reported as leaving production
untouched. The published app may use the same databases.

**How to apply:** Before any "development" database write, compare hosts with the
shared secrets without printing them. Real isolation needs a separate branch.
