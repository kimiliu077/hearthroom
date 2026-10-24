#!/usr/bin/env bash
set -euo pipefail

compose_file="${COMPOSE_FILE:-docker-compose.prod.yml}"
backup_dir="${BACKUP_DIR:-./backups}"
retention_days="${BACKUP_RETENTION_DAYS:-14}"
timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
backup_file="${backup_dir}/commonroom-${timestamp}.dump"

mkdir -p "$backup_dir"
tmp_file="$(mktemp "${backup_dir}/.commonroom-${timestamp}.XXXXXX.dump")"
trap 'rm -f "$tmp_file"' EXIT

docker compose -f "$compose_file" exec -T db sh -c \
  'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom' \
  > "$tmp_file"

docker compose -f "$compose_file" exec -T db sh -c \
  'pg_restore --list >/dev/null' < "$tmp_file"

mv "$tmp_file" "$backup_file"
trap - EXIT

find "$backup_dir" -type f -name 'commonroom-*.dump' \
  -mtime "+$retention_days" -delete

echo "Created PostgreSQL backup: $backup_file"
