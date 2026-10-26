#!/usr/bin/env bash
set -euo pipefail

[[ "$(id -u)" -eq 0 ]] || {
  echo "Run this installer with sudo" >&2
  exit 1
}

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
app_dir="${APP_DIR:-$(cd "$script_dir/.." && pwd -P)}"
ops_user="${OPS_USER:-${SUDO_USER:-ubuntu}}"

[[ "$app_dir" =~ ^/[A-Za-z0-9._/-]+$ ]] || {
  echo "APP_DIR contains unsupported characters" >&2
  exit 2
}
[[ "$ops_user" =~ ^[a-z_][a-z0-9_-]*[$]?$ ]] || {
  echo "OPS_USER is invalid" >&2
  exit 2
}
id "$ops_user" >/dev/null
ops_group="$(id -gn "$ops_user")"

for command_name in docker curl flock getent systemctl systemd-analyze; do
  command -v "$command_name" >/dev/null || {
    echo "Missing required command: $command_name" >&2
    exit 1
  }
done
getent group docker >/dev/null || {
  echo "The docker group does not exist" >&2
  exit 1
}

app_domain="$(sed -n 's/^APP_DOMAIN=//p' "$app_dir/.env" | tail -n 1)"
[[ "$app_domain" =~ ^[A-Za-z0-9.-]+$ ]] || {
  echo "APP_DOMAIN is missing or invalid in $app_dir/.env" >&2
  exit 1
}

install -d -o "$ops_user" -g "$ops_group" -m 0700 \
  /var/backups/commonroom /var/lib/commonroom-ops

ops_env=/etc/commonroom-ops.env
if [[ ! -e "$ops_env" ]]; then
  install -m 0600 /dev/null "$ops_env"
  {
    printf 'PUBLIC_HEALTH_URL=https://%s/api/health\n' "$app_domain"
    printf 'BACKUP_DIR=/var/backups/commonroom\n'
    printf 'BACKUP_RETENTION_DAYS=14\n'
    printf 'MAX_BACKUP_AGE_MINUTES=1800\n'
    printf 'MIN_FREE_DISK_PERCENT=10\n'
    printf '# ALERT_WEBHOOK_URL=https://replace-with-your-private-webhook\n'
  } > "$ops_env"
fi

for unit_template in "$app_dir"/deploy/systemd/*.in; do
  unit_name="$(basename "${unit_template%.in}")"
  sed -e "s|@@APP_DIR@@|$app_dir|g" \
      -e "s|@@OPS_USER@@|$ops_user|g" \
      -e "s|@@OPS_GROUP@@|$ops_group|g" \
      "$unit_template" > "/etc/systemd/system/$unit_name"
  chmod 0644 "/etc/systemd/system/$unit_name"
done

systemd-analyze verify \
  /etc/systemd/system/commonroom-backup.service \
  /etc/systemd/system/commonroom-backup.timer \
  /etc/systemd/system/commonroom-monitor.service \
  /etc/systemd/system/commonroom-monitor.timer
systemctl daemon-reload
systemctl enable --now commonroom-backup.timer commonroom-monitor.timer
systemctl start commonroom-backup.service
systemctl start commonroom-monitor.service

echo "Installed CommonRoom backup and monitoring timers"
systemctl list-timers --all 'commonroom-*' --no-pager
