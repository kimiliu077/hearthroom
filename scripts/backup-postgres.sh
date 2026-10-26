#!/usr/bin/env bash
set -euo pipefail
umask 077

compose_file="${COMPOSE_FILE:-docker-compose.prod.yml}"
backup_dir="${BACKUP_DIR:-/var/backups/commonroom}"
retention_days="${BACKUP_RETENTION_DAYS:-14}"
timestamp="$(date -u +%Y%m%dT%H%M%SZ)"

[[ "$retention_days" =~ ^[0-9]+$ ]] || {
  echo "BACKUP_RETENTION_DAYS must be a non-negative integer" >&2
  exit 2
}
[[ ! -L "$backup_dir" ]] || {
  echo "Refusing to use a symlink as BACKUP_DIR: $backup_dir" >&2
  exit 2
}
mkdir -p "$backup_dir"
backup_dir="$(cd "$backup_dir" && pwd -P)"
backup_file="${backup_dir}/commonroom-${timestamp}.dump"

exec 9>"${backup_dir}/.postgres-backup.lock"
flock -n 9 || {
  echo "Another PostgreSQL backup is already running" >&2
  exit 1
}

db_container="$(docker compose -f "$compose_file" ps -q db)"
[[ -n "$db_container" ]] || {
  echo "PostgreSQL container is not running" >&2
  exit 1
}

tmp_file="$(mktemp "${backup_dir}/.commonroom-${timestamp}.XXXXXX.dump")"
trap 'rm -f "$tmp_file"' EXIT

docker compose -f "$compose_file" exec -T db sh -c \
  'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom' \
  > "$tmp_file"

docker compose -f "$compose_file" exec -T db sh -c \
  'pg_restore --list >/dev/null' < "$tmp_file"

mv "$tmp_file" "$backup_file"
chmod 600 "$backup_file"
trap - EXIT

find "$backup_dir" -xdev -type f -name 'commonroom-*.dump' \
  -mtime "+$retention_days" -delete

echo "Created PostgreSQL backup: $backup_file"
