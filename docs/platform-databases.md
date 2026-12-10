# Platform development databases

The HRMS uses a separate Neon development project named
`zefohr-platform-development`, in Singapore (`aws-ap-southeast-1`), running
PostgreSQL 17. Its compute is limited to 0.25 CU. The account's free-plan idle
behavior was left unchanged; custom suspend settings are not available on this
account. No plan upgrade was made.

This is not the marketing database. No website tables, content, accounts or
connection settings have been moved or replaced.

## Database and role mapping

| Purpose | Database | Role | Environment key |
| --- | --- | --- | --- |
| Control-plane runtime | `zefohr_control_plane` | `zefohr_platform_app` | `PARENT_DATABASE_URL` |
| Trial HRMS runtime | `zefohr_trials` | `zefohr_trial_app` | `TRIAL_DATABASE_URL` |
| Control-plane migrations, operator use only | `zefohr_control_plane` | `zefohr_migrator` | `PARENT_MIGRATION_DATABASE_URL` |
| Trial schema migrations, operator use only | `zefohr_trials` | `zefohr_migrator` | `TRIAL_MIGRATION_DATABASE_URL` |

Copy runtime connection strings from Neon's Connect dialog using the exact
database and role combinations above. Use direct connections, with the TLS
settings supplied by Neon. Save them through project Secrets, never in source,
chat, browser variables or committed files.

The running services need only the first two connections. The elevated
migration connections can remain operator-managed; they are only necessary when
running the migration CLI without the Neon management connection.

`TRIAL_APP_ROLE=zefohr_trial_app` is already configured for development.

## Prepared schema

- The control-plane migration has been applied and recorded.
- The Core HRMS trial migration has been applied and recorded.
- Module and plan catalogues have been seeded. All three plans remain inactive
  until limits, prices and tax settings are approved.
- The pg-boss schema and `platform_events` queue have been initialized.
- Application roles have no superuser, database-creation, role-creation or
  RLS-bypass privileges.
- Neither application role can connect to the other database.
- Runtime roles do not own or inherit ownership of application data tables.
- The trial's six Core HRMS tables force row-level security.
- The control-plane app can append audit records but cannot update or delete
  them or modify migration history.

## Queue bootstrap

pg-boss owns objects only inside its `pgboss` schema. API/worker startup checks
the installed queue version with automatic migrations disabled. Future queue
upgrades are explicit:

```sh
npm run db:platform:migrate:queue
```

For a fresh local database, an operator must first create a `pgboss` schema
owned by the application role. If the operator cannot assign schema ownership
to that role directly, the setup sequence is:

1. Database owner temporarily grants database `CREATE` to the application role.
2. Application role creates the empty `pgboss` schema.
3. Database owner revokes database `CREATE` from the application role.
4. Run the queue migration command as the application role.

The bootstrap command deliberately omits `CREATE SCHEMA IF NOT EXISTS`.
PostgreSQL still demands database-wide `CREATE` for that statement even when the
schema already exists. Do not permanently grant that privilege to resolve a
startup error.

## Verified against the development database

The test in `apps/platform-api/src/database/tests/tenant-isolation.sql` ran as
the real trial application role. It checked:

- No context means no readable fixture rows and no permitted inserts.
- Tenant A cannot read, insert, update or delete Tenant B's records.
- Tenant B cannot read Tenant A's employee.
- An employee cannot reference another tenant's department.
- All Core tables force RLS, and the application role does not inherit table
  ownership.

The test rolls back its own subtransaction. A database-owner check confirmed
zero departments and zero employees remained after execution.

To repeat using a configured runtime connection:

```sh
npm run db:platform:test-isolation
```

Both runtime connections have also been validated using the saved application
settings. The API reports database readiness, and the portal now displays its
sign-in screen rather than the setup screen. Security keys passed the required
length and distinct-value checks.

This does not establish that signup, payment activation or provisioning works
end-to-end. Those tests still require approved plan limits and the remaining
Phase 1 implementation. A manually provisioned development owner has passed
real browser sign-in, subscription/payment-history access and logout checks.
