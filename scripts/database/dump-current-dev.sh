#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?Run this script inside the Replit Shell with DATABASE_URL available.}"

if ! command -v pg_dump >/dev/null 2>&1; then
  echo "pg_dump is required. Install PostgreSQL client tools." >&2
  exit 1
fi

output_file="${1:-generated-artifacts/zefohr-current.dump}"
output_dir="$(dirname -- "$output_file")"
mkdir -p "$output_dir"

# Keep the exported database private by default. The archive includes account
# records and lead data, so do not commit or publicly share it.
umask 077
pg_dump \
  --format=custom \
  --no-owner \
  --no-acl \
  --file="$output_file" \
  "$DATABASE_URL"
chmod 600 "$output_file"

printf 'Database dump created: %s\n' "$output_file"
