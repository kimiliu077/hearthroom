#!/usr/bin/env bash
set -euo pipefail

backup_dir="${BACKUP_DIR:-/var/backups/commonroom}"
max_backup_age_minutes="${MAX_BACKUP_AGE_MINUTES:-1800}"
min_free_disk_percent="${MIN_FREE_DISK_PERCENT:-10}"
state_file="${MONITOR_STATE_FILE:-/var/lib/commonroom-ops/monitor.state}"
public_health_url="${PUBLIC_HEALTH_URL:-}"
alert_webhook_url="${ALERT_WEBHOOK_URL:-}"
backup_signing_public_key="${BACKUP_SIGNING_PUBLIC_KEY_FILE:-/etc/commonroom-backup-signing.pub}"
script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=lib/docker-service.sh
source "$script_dir/lib/docker-service.sh"

[[ "$max_backup_age_minutes" =~ ^[0-9]+$ ]] || {
  echo "MAX_BACKUP_AGE_MINUTES must be a non-negative integer" >&2
  exit 2
}
[[ "$min_free_disk_percent" =~ ^[0-9]+$ ]] || {
  echo "MIN_FREE_DISK_PERCENT must be a non-negative integer" >&2
  exit 2
}

mkdir -p "$(dirname "$state_file")"
failures=()

for service in db api web ollama clamd caddy; do
  container_id="$(find_compose_container "$service" || true)"
  if [[ -z "$container_id" ]]; then
    failures+=("$service container is not running")
    continue
  fi
  container_state="$(docker inspect --format \
    '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' \
    "$container_id" 2>/dev/null || true)"
  if [[ "$container_state" != "healthy" && "$container_state" != "running" ]]; then
    failures+=("$service container state is $container_state")
  fi
done

if [[ -n "$public_health_url" ]]; then
  health_body="$(curl --fail --silent --show-error --max-time 15 \
    --retry 2 --retry-all-errors "$public_health_url" 2>/dev/null || true)"
  [[ "$health_body" == *'"status":"ok"'* ]] || \
    failures+=("public API health check failed")
fi

verify_backup_family() {
  local pattern="$1" label="$2" latest_backup=""
  latest_backup="$(find "$backup_dir" -maxdepth 1 -type f -name "$pattern" -print | sort | tail -n 1)"
  if [[ -z "$latest_backup" ]]; then
    failures+=("no $label backup found")
    return
  fi
  if [[ ! -f "${latest_backup}.sig" ]] || ! openssl pkeyutl -verify -rawin -pubin -inkey "$backup_signing_public_key" -in "$latest_backup" -sigfile "${latest_backup}.sig" >/dev/null 2>&1; then
    failures+=("latest $label backup signature is missing or invalid")
  fi
  local now_epoch backup_epoch backup_age_minutes
  now_epoch="$(date +%s)"
  backup_epoch="$(stat -c %Y "$latest_backup")"
  backup_age_minutes="$(( (now_epoch - backup_epoch) / 60 ))"
  (( backup_age_minutes <= max_backup_age_minutes )) || failures+=("latest $label backup is ${backup_age_minutes} minutes old")
}

if [[ ! -d "$backup_dir" || -L "$backup_dir" ]]; then
  failures+=("backup directory is missing or unsafe")
else
  verify_backup_family 'commonroom-*.dump.enc' 'PostgreSQL'
  verify_backup_family 'uploads-*.tar.gz.enc' 'uploads'
fi

used_percent="$(df -P -- "${backup_dir%/*}" 2>/dev/null | \
  awk 'NR == 2 {gsub(/%/, "", $5); print $5}')"
if [[ "$used_percent" =~ ^[0-9]+$ ]]; then
  free_percent="$((100 - used_percent))"
  (( free_percent >= min_free_disk_percent )) || \
    failures+=("only ${free_percent}% disk space remains")
else
  failures+=("could not determine free disk space")
fi

previous_state="$(cat "$state_file" 2>/dev/null || true)"
if (( ${#failures[@]} > 0 )); then
  message="CommonRoom production alert: $(IFS='; '; echo "${failures[*]}")"
  current_state="failed"
else
  current_state="healthy"
  if [[ "$previous_state" == "failed" ]]; then
    message="CommonRoom production recovered: containers, HTTPS, database/uploads backups, and disk are healthy"
  else
    message="CommonRoom production healthy: containers, HTTPS, database/uploads backups, and disk are healthy"
  fi
fi

send_alert() {
  local alert_message="$1"
  [[ -n "$alert_webhook_url" ]] || return 0
  local payload
  payload="$(python3 -c \
    'import json,sys; print(json.dumps({"text":sys.argv[1], "content":sys.argv[1]}))' \
    "$alert_message")"
  curl --fail --silent --show-error --max-time 15 \
    -H 'Content-Type: application/json' --data-binary "$payload" \
    "$alert_webhook_url" >/dev/null || \
    echo "Warning: alert webhook delivery failed" >&2
}

if [[ "$current_state" != "$previous_state" ]]; then
  send_alert "$message"
fi
printf '%s\n' "$current_state" > "$state_file"

if [[ "$current_state" == "failed" ]]; then
  printf '%s\n' "$message" >&2
  exit 1
fi
printf '%s\n' "$message"
