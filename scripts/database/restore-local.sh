#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 || -z "${1:-}" ]]; then
  echo "Usage: LOCAL_DATABASE_URL='postgresql://...' bash scripts/database/restore-local.sh <dump-file>" >&2
  exit 2
fi

: "${LOCAL_DATABASE_URL:?Set LOCAL_DATABASE_URL to a new, empty local PostgreSQL database.}"

dump_file="$1"
if [[ ! -r "$dump_file" ]]; then
  echo "Cannot read dump file: $dump_file" >&2
  exit 1
fi

for command_name in pg_restore psql node; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "$command_name is required. Install PostgreSQL client tools." >&2
    exit 1
  fi
done

# This script is intended only for a computer-local PostgreSQL instance.
# Reject remote URLs to prevent accidentally restoring into Replit or another
# shared/production database.
target_host="$(
  node -e '
    try {
      const url = new URL(process.env.LOCAL_DATABASE_URL);
      if (!["postgres:", "postgresql:"].includes(url.protocol)) process.exit(2);
      process.stdout.write((url.hostname || url.searchParams.get("host") || "").toLowerCase());
    } catch {
      process.exit(2);
    }
  '
)" || {
  echo "LOCAL_DATABASE_URL must be a valid PostgreSQL connection URL." >&2
  exit 1
}
case "$target_host" in
  localhost|127.0.0.1|::1|\[::1\]|host.docker.internal|*.localhost|/*) ;;
  *)
    echo "Refusing to restore to a remote host. Use a local PostgreSQL URL or local Unix socket." >&2
    exit 1
    ;;
esac

pg_restore --list "$dump_file" >/dev/null

existing_tables="$(
  psql "$LOCAL_DATABASE_URL" \
    --no-psqlrc \
    --tuples-only \
    --no-align \
    --set=ON_ERROR_STOP=1 \
    --command="SELECT count(*) FROM pg_catalog.pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema');"
)"
if [[ ! "$existing_tables" =~ ^0$ ]]; then
  echo "Refusing to restore: the target database contains ${existing_tables} user table(s)." >&2
  echo "Create a new empty local database and point LOCAL_DATABASE_URL to it." >&2
  exit 1
fi

pg_restore \
  --exit-on-error \
  --no-owner \
  --no-acl \
  --dbname="$LOCAL_DATABASE_URL" \
  "$dump_file"

psql "$LOCAL_DATABASE_URL" \
  --no-psqlrc \
  --set=ON_ERROR_STOP=1 \
  --command="SELECT (SELECT count(*) FROM site_content) AS content_sections, (SELECT count(*) FROM pages) AS pages, (SELECT count(*) FROM posts) AS posts, (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM leads) AS leads;"

echo "Local database restore complete."
