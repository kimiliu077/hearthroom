#!/usr/bin/env bash
set -euo pipefail

compose_file="${COMPOSE_FILE:-docker-compose.prod.yml}"
backup_dir="${BACKUP_DIR:-/var/backups/commonroom}"
backup_file="${1:-}"

if [[ -z "$backup_file" ]]; then
  backup_file="$(find "$backup_dir" -maxdepth 1 -type f \
    -name 'commonroom-*.dump' -print | sort | tail -n 1)"
fi

[[ -n "$backup_file" && -f "$backup_file" && ! -L "$backup_file" ]] || {
  echo "No regular PostgreSQL backup file found" >&2
  exit 1
}
[[ -s "$backup_file" ]] || {
  echo "PostgreSQL backup is empty: $backup_file" >&2
  exit 1
}

restore_db="commonroom_restore_$(date -u +%Y%m%d%H%M%S)_$$"
cleanup() {
  docker compose -f "$compose_file" exec -T db sh -c \
    'dropdb -U "$POSTGRES_USER" --if-exists --force "$1"' sh "$restore_db" \
    >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker compose -f "$compose_file" exec -T db sh -c \
  'createdb -U "$POSTGRES_USER" -T template0 "$1"' sh "$restore_db"
docker compose -f "$compose_file" exec -T db sh -c \
  'pg_restore -U "$POSTGRES_USER" -d "$1" --exit-on-error --no-owner --no-privileges' \
  sh "$restore_db" < "$backup_file"

table_count="$(docker compose -f "$compose_file" exec -T db sh -c \
  'psql -U "$POSTGRES_USER" -d "$1" -Atqc \
    "select count(*) from information_schema.tables where table_schema = '\''public'\''"' \
  sh "$restore_db")"
[[ "$table_count" =~ ^[1-9][0-9]*$ ]] || {
  echo "Restore drill produced no public tables" >&2
  exit 1
}

docker compose -f "$compose_file" exec -T db sh -c \
  'psql -U "$POSTGRES_USER" -d "$1" -Atqc "select version_num from alembic_version"' \
  sh "$restore_db" >/dev/null

echo "Verified PostgreSQL backup by isolated restore: $backup_file ($table_count tables)"
