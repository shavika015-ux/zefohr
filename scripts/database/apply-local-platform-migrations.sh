#!/usr/bin/env bash
set -euo pipefail

# This applies the repository's pending Platform API migrations to PostgreSQL
# databases on this computer. The latest dashboard commit adds no schema
# migration, so this applies existing pending migrations only.

root_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root_dir"

for name in \
  LOCAL_PARENT_MIGRATION_DATABASE_URL \
  LOCAL_TRIAL_MIGRATION_DATABASE_URL \
  LOCAL_TRIAL_RUNTIME_DATABASE_URL \
  LOCAL_TRIAL_APP_ROLE
do
  if [[ -z "${!name:-}" ]]; then
    echo "Set $name in your local shell before running this script." >&2
    exit 2
  fi
done

local_database_name() {
  local variable_name="$1"
  node - "$variable_name" <<'NODE'
const name = process.argv[2];
try {
  const url = new URL(process.env[name]);
  if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new Error();
  const host = (url.hostname || "").toLowerCase();
  const isLocalHost =
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]" ||
    host === "host.docker.internal" ||
    host.endsWith(".localhost");
  if (!isLocalHost) {
    console.error(`Refusing non-local database host in ${name}.`);
    process.exit(1);
  }
  const databaseName = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  if (!databaseName) throw new Error();
  process.stdout.write(databaseName);
} catch {
  console.error(`${name} must be a valid local PostgreSQL URL with a database name.`);
  process.exit(1);
}
NODE
}

platform_db="$(local_database_name LOCAL_PARENT_MIGRATION_DATABASE_URL)"
tenant_migration_db="$(local_database_name LOCAL_TRIAL_MIGRATION_DATABASE_URL)"
tenant_runtime_db="$(local_database_name LOCAL_TRIAL_RUNTIME_DATABASE_URL)"

node <<'NODE'
try {
  const migration = new URL(process.env.LOCAL_TRIAL_MIGRATION_DATABASE_URL);
  const runtime = new URL(process.env.LOCAL_TRIAL_RUNTIME_DATABASE_URL);
  const sameDatabase =
    migration.hostname.toLowerCase() === runtime.hostname.toLowerCase() &&
    (migration.port || "5432") === (runtime.port || "5432") &&
    decodeURIComponent(migration.pathname) === decodeURIComponent(runtime.pathname);
  const differentRoles =
    decodeURIComponent(migration.username) !== decodeURIComponent(runtime.username);
  if (!sameDatabase || !differentRoles) {
    console.error("Tenant migration and runtime URLs must target the same local database with different roles.");
    process.exit(1);
  }
} catch {
  console.error("Could not validate the local tenant database URLs.");
  process.exit(1);
}
NODE

if [[ "$tenant_migration_db" != "$tenant_runtime_db" ]]; then
  echo "Tenant migration and runtime URLs name different databases." >&2
  exit 1
fi

printf 'Platform/control-plane database: %s\n' "$platform_db"
printf 'Tenant database: %s\n' "$tenant_migration_db"
echo "Only localhost database hosts are accepted."

if [[ "${1:-}" == "--yes" ]]; then
  shift
elif [[ $# -gt 0 ]]; then
  echo "Usage: bash scripts/database/apply-local-platform-migrations.sh [--yes]" >&2
  exit 2
else
  read -r -p "Apply pending project migrations to these local databases? [y/N] " answer
  case "$answer" in
    y|Y|yes|YES) ;;
    *) echo "No migrations were applied."; exit 0 ;;
  esac
fi

PARENT_MIGRATION_DATABASE_URL="$LOCAL_PARENT_MIGRATION_DATABASE_URL" \
  npm run db:platform:migrate

TRIAL_MIGRATION_DATABASE_URL="$LOCAL_TRIAL_MIGRATION_DATABASE_URL" \
TRIAL_DATABASE_URL="$LOCAL_TRIAL_RUNTIME_DATABASE_URL" \
TRIAL_APP_ROLE="$LOCAL_TRIAL_APP_ROLE" \
  npm run db:platform:migrate:tenants

echo "Local Platform API migrations finished."
